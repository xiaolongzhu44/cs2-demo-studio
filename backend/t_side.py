"""CS2 T-Side Offensive Role Classification & Lurker / Tumor Impact Analysis.

Analyzes every T-side round of a CS2 demo using all 5 T players' and CT defenders'
spatial trajectories, combat events, utility throws, and bomb timing:
1. Per-round role classification: entry / trade / support / lurker / flex
2. Lurker impact on the Main Pack (CT pinning, flank cutoffs, sync lag, pack-wiped-while-far)
3. Lurker impact on Round Wins (win-rate delta, impact kills vs exit garbage kills)
4. Tumor Index (0-100) & clear verdict: 黄金自由人 / 合格自由人 / 脱节隐患 / 严重脱离 · 团队瘤子
"""

from __future__ import annotations

import math
import os
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

try:
    from demoparser2 import DemoParser  # type: ignore
    DEMOPARSER2_AVAILABLE = True
except Exception:  # pragma: no cover
    DemoParser = None  # type: ignore
    DEMOPARSER2_AVAILABLE = False

from backend.highlights import normalize_team
from backend.parser import (
    DEFAULT_MAP_BOUNDS,
    DemoParseError,
    _df_to_records,
    _parse_event_safe,
    _safe_bool,
    _safe_float,
    _safe_int,
    _validate_demo_for_deep_parse,
    resolve_and_validate_demo,
)
from backend.review import UNITS_TO_METERS, format_callout_name

ROLE_LABELS: Dict[str, str] = {
    "entry": "突破手",
    "trade": "补枪手",
    "support": "道具支援",
    "lurker": "自由人",
    "flex": "默认机动",
}


def _finite(val: Any, default: float = 0.0) -> float:
    if val is None:
        return default
    try:
        f = float(val)
    except (TypeError, ValueError):
        return default
    if math.isnan(f) or math.isinf(f):
        return default
    return f


def _clamp_int(val: float, lo: int = 0, hi: int = 100) -> int:
    return int(max(lo, min(hi, round(_finite(val, float(lo))))))


def _dist_m(p1: Tuple[float, float], p2: Tuple[float, float]) -> float:
    return math.hypot(p1[0] - p2[0], p1[1] - p2[1]) * UNITS_TO_METERS


def _compute_bounds(coords: List[Tuple[float, float]], map_name: str) -> Dict[str, float]:
    if coords:
        xs = [c[0] for c in coords]
        ys = [c[1] for c in coords]
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        pad_x = max(250.0, (max_x - min_x) * 0.12)
        pad_y = max(250.0, (max_y - min_y) * 0.12)
        return {
            "min_x": round(min_x - pad_x, 1),
            "max_x": round(max_x + pad_x, 1),
            "min_y": round(min_y - pad_y, 1),
            "max_y": round(max_y + pad_y, 1),
        }
    return dict(
        DEFAULT_MAP_BOUNDS.get(
            map_name.lower(),
            {"min_x": -2500.0, "max_x": 2500.0, "min_y": -2500.0, "max_y": 2500.0},
        )
    )


# ---------------------------------------------------------------------------
# Pure Unit-Testable Spatial Clustering, Role Assignment & Lurker Scoring
# ---------------------------------------------------------------------------

def cluster_main_pack(
    t_positions: Dict[str, Tuple[float, float]],
    link_dist_m: float = 18.0,
) -> Tuple[Set[str], Tuple[float, float]]:
    """
    Cluster alive T players by pairwise 2D distance to find the Main Pack (大部队).
    Returns (pack_member_ids, (centroid_x, centroid_y)).
    """
    if not t_positions:
        return set(), (0.0, 0.0)
    ids = list(t_positions.keys())
    if len(ids) == 1:
        only = ids[0]
        return {only}, t_positions[only]

    # Build adjacency graph for players within link_dist_m
    adj: Dict[str, Set[str]] = {pid: set() for pid in ids}
    for i in range(len(ids)):
        for j in range(i + 1, len(ids)):
            a, b = ids[i], ids[j]
            if _dist_m(t_positions[a], t_positions[b]) <= link_dist_m:
                adj[a].add(b)
                adj[b].add(a)

    visited: Set[str] = set()
    components: List[Set[str]] = []
    for pid in ids:
        if pid in visited:
            continue
        comp: Set[str] = set()
        stack = [pid]
        while stack:
            cur = stack.pop()
            if cur in visited:
                continue
            visited.add(cur)
            comp.add(cur)
            stack.extend(adj[cur] - visited)
        components.append(comp)

    def _comp_spread(comp: Set[str]) -> float:
        if len(comp) <= 1:
            return 9999.0
        cx = sum(t_positions[p][0] for p in comp) / len(comp)
        cy = sum(t_positions[p][1] for p in comp) / len(comp)
        return sum(_dist_m(t_positions[p], (cx, cy)) for p in comp) / len(comp)

    # Largest cluster wins; tie-break by tightest internal spread
    best = sorted(components, key=lambda c: (-len(c), _comp_spread(c)))[0]

    # If everyone is completely spread out (max cluster == 1), pick closest pair as proto-pack
    if len(best) == 1 and len(ids) >= 2:
        best_pair = (ids[0], ids[1])
        best_d = _dist_m(t_positions[ids[0]], t_positions[ids[1]])
        for i in range(len(ids)):
            for j in range(i + 1, len(ids)):
                d = _dist_m(t_positions[ids[i]], t_positions[ids[j]])
                if d < best_d:
                    best_d = d
                    best_pair = (ids[i], ids[j])
        best = {best_pair[0], best_pair[1]}

    cx = sum(t_positions[p][0] for p in best) / len(best)
    cy = sum(t_positions[p][1] for p in best) / len(best)
    return best, (cx, cy)


def classify_round_roles(player_metrics: Dict[str, Dict[str, Any]]) -> Dict[str, str]:
    """
    Classify each T-side player in a round into one of:
    lurker | entry | trade | support | flex.
    """
    roles: Dict[str, str] = {}
    if not player_metrics:
        return roles

    # 1. Identify lurkers (solo/separated from main pack; cap at 2 per round so balanced 2-2-1 splits only tag true solo lurkers)
    lurk_cands: List[Tuple[float, float, str]] = []
    non_lurkers: List[str] = []
    for sid, m in player_metrics.items():
        solo_pct = _finite(m.get("solo_time_pct"), 0.0)
        avg_dist = _finite(m.get("avg_dist_to_pack_m"), 0.0)
        if solo_pct >= 40.0 or (avg_dist >= 22.0 and solo_pct >= 28.0):
            lurk_cands.append((solo_pct, avg_dist, sid))
        else:
            non_lurkers.append(sid)

    if len(lurk_cands) > 2:
        lurk_cands.sort(reverse=True)
        for _, _, sid in lurk_cands[:2]:
            roles[sid] = "lurker"
        for _, _, sid in lurk_cands[2:]:
            non_lurkers.append(sid)
    else:
        for _, _, sid in lurk_cands:
            roles[sid] = "lurker"

    if not non_lurkers:
        return roles

    # 2. Entry fragger: highest front-line lead / pack opening duel among main pack players
    def _entry_key(sid: str) -> Tuple[float, float, float]:
        m = player_metrics[sid]
        took_open = 1.0 if m.get("took_pack_opening") else 0.0
        lead = _finite(m.get("lead_ratio"), 0.0)
        closeness = -_finite(m.get("avg_dist_to_pack_m"), 0.0)
        return (took_open, lead, closeness)

    entry_sid = max(non_lurkers, key=_entry_key)
    roles[entry_sid] = "entry"
    remaining = [s for s in non_lurkers if s != entry_sid]

    # 3. Trade fragger: tightly follows entry / gets or enables trade
    if remaining:
        def _trade_key(sid: str) -> Tuple[float, float, float]:
            m = player_metrics[sid]
            got_trade = 1.0 if m.get("had_trade_event") else 0.0
            ts_ratio = _finite(m.get("trade_support_ratio"), 0.0)
            closeness = -_finite(m.get("avg_dist_to_pack_m"), 0.0)
            return (got_trade, ts_ratio, closeness)

        best_trader = max(remaining, key=_trade_key)
        tm = player_metrics[best_trader]
        if tm.get("had_trade_event") or _finite(tm.get("trade_support_ratio"), 0.0) >= 0.25 or _finite(tm.get("avg_dist_to_pack_m"), 99.0) <= 14.0:
            roles[best_trader] = "trade"
            remaining.remove(best_trader)

    # 4. Support vs Flex for remaining players
    for sid in remaining:
        m = player_metrics[sid]
        util_cnt = int(m.get("utility_count", 0))
        planted = bool(m.get("planted_bomb", False))
        avg_dist = _finite(m.get("avg_dist_to_pack_m"), 0.0)
        solo_pct = _finite(m.get("solo_time_pct"), 0.0)
        if (util_cnt >= 1 or planted) and avg_dist <= 18.0:
            roles[sid] = "support"
        elif solo_pct >= 18.0 or avg_dist >= 14.0:
            roles[sid] = "flex"
        else:
            roles[sid] = "support" if util_cnt >= 1 else "flex"

    return roles


def classify_lurker_verdict(lurk_rounds: int, tumor_index: int) -> Tuple[str, str]:
    """Map lurker rounds & tumor_index (0-100) to exact (verdict_level, verdict_label)."""
    if lurk_rounds <= 0:
        return "pack_player", "主力大部队"
    if tumor_index < 28:
        return "elite_lurker", "黄金自由人"
    if tumor_index < 50:
        return "solid_lurker", "合格自由人"
    if tumor_index < 70:
        return "disconnected", "脱节隐患"
    return "tumor", "严重脱离 · 团队瘤子"


def evaluate_lurk_round(
    *,
    ct_pinned_count: int,
    flank_kills: int,
    impact_kills: int,
    exit_garbage_kills: int,
    sync_lag_sec: Optional[float],
    pack_wiped_while_far: bool,
    solo_early_death: bool,
    t_won: bool,
    lurker_damage: int = 0,
    avg_dist_to_pack_m: float = 25.0,
) -> Dict[str, Any]:
    """Evaluate a single lurk round's pack impact, win impact, and tumor index."""
    # A. Pack Impact Score (0-100)
    pack_score = 48.0
    pack_score += min(36.0, ct_pinned_count * 22.0)
    pack_score += min(30.0, flank_kills * 18.0)
    pack_score += min(24.0, impact_kills * 12.0)
    if sync_lag_sec is not None and sync_lag_sec <= 6.0:
        pack_score += 10.0
    elif sync_lag_sec is None or sync_lag_sec > 14.0:
        pack_score -= 14.0
    if pack_wiped_while_far:
        pack_score -= 28.0
    if solo_early_death:
        pack_score -= 22.0
    if ct_pinned_count == 0 and impact_kills == 0 and flank_kills == 0:
        pack_score -= 12.0
    pack_impact_score = _clamp_int(pack_score)

    # B. Win Impact Score (0-100)
    win_score = 46.0
    if t_won:
        win_score += 18.0
    win_score += min(36.0, impact_kills * 18.0)
    if ct_pinned_count >= 1:
        win_score += 10.0
    if lurker_damage >= 80 and not pack_wiped_while_far:
        win_score += 8.0
    if pack_wiped_while_far and not t_won:
        win_score -= 24.0
    if solo_early_death:
        win_score -= 20.0
    if exit_garbage_kills > 0 and impact_kills == 0:
        win_score -= min(24.0, exit_garbage_kills * 12.0)
    win_impact_score = _clamp_int(win_score)

    # C. Tumor Index (0-100, higher = worse team disconnect / tumor behavior)
    tumor = 36.0
    if pack_wiped_while_far:
        tumor += 34.0
    if solo_early_death:
        tumor += 28.0
    if sync_lag_sec is None:
        tumor += 14.0
    elif sync_lag_sec > 6.0:
        tumor += min(18.0, (sync_lag_sec - 6.0) * 1.4)
    if exit_garbage_kills > 0 and impact_kills == 0:
        tumor += min(24.0, exit_garbage_kills * 12.0)
    if ct_pinned_count == 0 and impact_kills == 0:
        tumor += 12.0
    if not t_won and impact_kills == 0 and ct_pinned_count == 0:
        tumor += 6.0

    # Positive lurker actions pull tumor index sharply down (capped so fatal solo errors aren't erased)
    if not solo_early_death:
        tumor -= min(22.0, ct_pinned_count * 12.0)
    tumor -= min(28.0, flank_kills * 16.0)
    tumor -= min(26.0, impact_kills * 14.0)
    if sync_lag_sec is not None and sync_lag_sec <= 6.0 and not solo_early_death:
        tumor -= 10.0
    if t_won and (impact_kills >= 1 or ct_pinned_count >= 1) and not pack_wiped_while_far:
        tumor -= 8.0

    if pack_wiped_while_far:
        tumor = max(tumor, 68.0)
    elif solo_early_death:
        tumor = max(tumor, 56.0)
    tumor_index = _clamp_int(tumor)

    # Round tag & narrative
    if pack_wiped_while_far:
        round_tag = "正面死光仍在远端"
    elif solo_early_death:
        round_tag = "走单白给送人数"
    elif exit_garbage_kills > 0 and impact_kills == 0:
        round_tag = "垃圾时间保枪杀"
    elif (flank_kills >= 1 or impact_kills >= 2) and tumor_index < 30:
        round_tag = "黄金绕后 · 断防建功"
    elif ct_pinned_count >= 1 and tumor_index < 45:
        round_tag = "有效牵制 CT 锚点"
    elif sync_lag_sec is not None and sync_lag_sec > 12.0:
        round_tag = "同步偏慢 · 脱节"
    elif tumor_index >= 60:
        round_tag = "无牵制脱离逛街"
    else:
        round_tag = "常规侧翼单摸"

    # Pack effect text
    pack_parts: List[str] = []
    if ct_pinned_count > 0:
        pack_parts.append(f"在正面爆发期牵制了 {ct_pinned_count} 名 CT 防守队员")
    else:
        pack_parts.append("未能有效吸引或牵制任何 CT 锚点")
    if flank_kills > 0:
        pack_parts.append(f"完成 {flank_kills} 次侧翼/断回防有效击杀")
    if sync_lag_sec is not None:
        pack_parts.append(f"与大部队交火同步延迟 {sync_lag_sec:.1f}s")
    else:
        pack_parts.append("大部队交火期间未形成同步接敌或汇合")
    pack_effect = "，".join(pack_parts) + "。"

    # Diagnosis text
    if pack_wiped_while_far:
        diagnosis = (
            f"严重脱节：正面大部队已阵亡 ≥3 人时仍距主战区 {avg_dist_to_pack_m:.1f}m 以上，且零有效击杀、零 CT 牵制，典型“卖队友慢摸”。"
        )
    elif solo_early_death:
        diagnosis = "走单白给：开局 30 秒内远离大部队独自阵亡（0 击杀且低伤害），直接让正面陷入 4v5 劣势。"
    elif exit_garbage_kills > 0 and impact_kills == 0:
        diagnosis = f"数据虚高：正面对枪期无作为，仅在必输残局中拿到 {exit_garbage_kills} 个保枪/垃圾时间击杀，对回合胜负无实质帮助。"
    elif tumor_index < 28:
        diagnosis = "高质量自由人回合：成功牵制敌方防守资源并精准把握大部队爆发 Timing，为团队拉开进攻空间。"
    elif tumor_index < 50:
        diagnosis = "合格单摸：保持了一定的侧翼信息与牵制价值，但同步切入时机还可进一步收紧。"
    else:
        diagnosis = "脱节偏严重：长期远离大部队但既未牵制 CT 也没能在爆发期给予火力呼应，建议提前提速或随队补枪。"

    return {
        "ct_pinned_count": int(ct_pinned_count),
        "flank_kills": int(flank_kills),
        "impact_kills": int(impact_kills),
        "exit_garbage_kills": int(exit_garbage_kills),
        "sync_lag_sec": round(sync_lag_sec, 1) if sync_lag_sec is not None else None,
        "pack_wiped_while_far": bool(pack_wiped_while_far),
        "solo_early_death": bool(solo_early_death),
        "pack_impact_score": pack_impact_score,
        "win_impact_score": win_impact_score,
        "tumor_index": tumor_index,
        "round_tag": round_tag,
        "pack_effect": pack_effect,
        "diagnosis": diagnosis,
    }


def _build_player_narratives(
    name: str,
    lurk_rounds: int,
    t_rounds: int,
    verdict_level: str,
    tumor_index: int,
    pack_impact_score: int,
    win_impact_score: int,
    lurk_wr: Optional[float],
    non_lurk_wr: Optional[float],
    win_rate_delta: Optional[float],
    metrics: Dict[str, Any],
    avg_dist_m: float,
    problem_rounds: List[int],
) -> Tuple[str, str, str, List[str]]:
    """Produce vivid, data-backed Chinese summaries & coaching advice for one T-side player."""
    if lurk_rounds == 0:
        pack_summary = (
            f"{name} 本半场 {t_rounds} 个 T 回合全部随主力大部队推进（与大部队均距 {avg_dist_m:.1f}m），"
            f"提供 {metrics['utility_for_pack']} 次道具支援，无脱离走单记录。"
        )
        win_summary = (
            f"团队抱团回合胜率 {non_lurk_wr:.1f}%，主打正面突破、补枪与道具协同，团队纪律性高。"
            if non_lurk_wr is not None
            else "全程参与大部队正面进攻与补枪协同。"
        )
        tumor_diag = "未出现脱离大部队走单行为，判定为【主力大部队】核心成员（瘤子指数 0）。"
        sugs = [
            "保持与大部队的紧凑协同节奏，可在对手重防单点时适时由队友或自己分出 1 名信息单摸拉扯防线。"
        ]
        return pack_summary, win_summary, tumor_diag, sugs

    ct_pin = metrics["ct_pinned_avg"]
    flank_k = metrics["flank_cutoff_kills"]
    imp_k = metrics["impact_kills"]
    exit_k = metrics["exit_garbage_kills"]
    wiped_far = metrics["pack_wiped_still_far_count"]
    early_d = metrics["solo_early_deaths"]
    sync_lag = metrics["avg_sync_lag_sec"]
    help_pct = metrics["pack_first_contact_help_pct"]

    # Pack effect summary
    pack_summary = (
        f"在 {lurk_rounds}/{t_rounds} 个 T 回合走单（均距大部队 {avg_dist_m:.1f}m），"
        f"场均牵制 {ct_pin:.2f} 名 CT、断回防/侧翼有效击杀 {flank_k} 次，"
        f"正面交火同期响应率 {help_pct:.0f}%"
    )
    if sync_lag is not None:
        pack_summary += f"（平均同步延迟 {sync_lag:.1f}s）。"
    else:
        pack_summary += "（多回合在正面爆发期未能同步接敌）。"
    if wiped_far > 0:
        pack_summary += f" 需注意有 {wiped_far} 回合正面队友死光时仍在远端未能呼应。"

    # Win effect summary
    if lurk_wr is not None and non_lurk_wr is not None and win_rate_delta is not None:
        sign = "+" if win_rate_delta >= 0 else ""
        win_summary = (
            f"走单回合胜率 {lurk_wr:.1f}% vs 随队推进胜率 {non_lurk_wr:.1f}%（差值 {sign}{win_rate_delta:.1f}%）；"
            f"走单期贡献有效击杀 {imp_k} 次、垃圾保枪杀 {exit_k} 次、后期残局 {metrics['late_clutch_wins']}/{metrics['late_clutch_attempts']} 胜。"
        )
    elif lurk_wr is not None:
        win_summary = (
            f"走单回合胜率 {lurk_wr:.1f}%；走单期贡献有效击杀 {imp_k} 次、垃圾保枪杀 {exit_k} 次、"
            f"后期残局 {metrics['late_clutch_wins']}/{metrics['late_clutch_attempts']} 胜。"
        )
    else:
        win_summary = f"走单期贡献有效击杀 {imp_k} 次、垃圾保枪杀 {exit_k} 次。"

    # Tumor diagnosis
    if verdict_level == "elite_lurker":
        tumor_diag = (
            f"【黄金自由人】（瘤子指数 {tumor_index}）：走单并非脱离团队，而是高效牵制 CT 回防与精准抓 Timing，"
            f"正面作用分 {pack_impact_score}、胜率作用分 {win_impact_score}，是极具价值的侧翼杀手。"
        )
    elif verdict_level == "solid_lurker":
        tumor_diag = (
            f"【合格自由人】（瘤子指数 {tumor_index}）：具备一定单摸牵制与侧翼威胁，整体可控，但在同步爆发与避免空转回合上仍有优化空间。"
        )
    elif verdict_level == "disconnected":
        tumor_diag = (
            f"【脱节隐患】（瘤子指数 {tumor_index}）：走单与正面大部队节奏脱节明显（正面死光仍在远端 {wiped_far} 次、走单白给 {early_d} 次、场均仅牵制 {ct_pin:.2f} 名 CT），"
            f"正在向低效单干滑落，需立刻校准同步时机。"
        )
    else:
        r_hint = "、".join(f"R{rn}" for rn in problem_rounds[:4]) if problem_rounds else "多个回合"
        tumor_diag = (
            f"【严重脱离 · 团队瘤子】（瘤子指数 {tumor_index}）：在 {r_hint} 等回合严重脱离正面大部队，"
            f"正面死光仍在远端 {wiped_far} 次、走单白给 {early_d} 次、垃圾时间保枪杀 {exit_k} 次且仅牵制 {ct_pin:.2f} 名 CT，"
            f"实质上让正面队友长期 4 打 5，严重伤害团队胜率！"
        )

    # Actionable suggestions
    sugs: List[str] = []
    if wiped_far >= 1:
        sugs.append(
            f"有 {wiped_far} 回合正面掉 3 人以上时仍在 24m 外慢摸：大部队投掷爆弹道具的瞬间必须立刻提速摸进侧翼或直接回撤汇合，禁止等队友死光才开始走。"
        )
    if sync_lag is not None and sync_lag > 7.0:
        sugs.append(
            f"与大部队爆发的平均同步延迟达 {sync_lag:.1f}s（理想 ≤5s）：开局前与指挥约定好爆弹时间点，提前 5 秒就位断回防点位。"
        )
    if ct_pin < 0.5:
        sugs.append(
            "场均牵制 CT 不足 0.5 人：说明 CT 已摸清你的静步习惯直接放空反清。单摸前可通过一颗假道具或暴露一次脚步声制造压力，真正锁住对面锚点。"
        )
    if early_d >= 1:
        sugs.append(
            f"发生 {early_d} 次走单开局白给：单摸核心目标是“活着拿信息与断回防”，前期避免无闪干拉 CT 重防架位。"
        )
    if exit_k >= 2 and exit_k >= imp_k:
        sugs.append(
            f"保枪/垃圾时间击杀（{exit_k}）高于有效击杀（{imp_k}）：宁可提前 10 秒参与正面 5v5 换人，也不要在 1v4 必输残局刷无关胜负的击杀。"
        )
    if not sugs:
        sugs.append("继续保持与大部队 5 秒内的同步切入节奏，并结合对方 CT 回防习惯灵活切换真假单摸。")

    return pack_summary, win_summary, tumor_diag, sugs[:4]


# ---------------------------------------------------------------------------
# Full Demo T-Side Analyzer
# ---------------------------------------------------------------------------

def analyze_t_side(
    demo_path: str,
    demo_record: Dict[str, Any],
    parsed_detail: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Analyze all T-side rounds of a CS2 demo: per-round 5-player role assignment,
    pack vs lurker trajectories, CT pinning, sync lag, and lurker vs tumor verdict.
    """
    playable_path, _header_peek = resolve_and_validate_demo(demo_path)

    demo_id = int(demo_record.get("id", 0))
    demo_filename = str(demo_record.get("filename") or os.path.basename(demo_path))
    map_name = str(demo_record.get("map_name") or "")
    tickrate = int(demo_record.get("tickrate") or 64) or 64
    rounds_meta: List[Dict[str, Any]] = parsed_detail.get("rounds") or []

    try:
        parser = DemoParser(playable_path)
    except Exception as exc:
        raise DemoParseError(f"无法打开 Demo 进行 T 侧分析：{exc}") from exc

    # Parse all needed game events in a single file pass (much faster than 7 separate parse_event calls!)
    want_events = [
        "player_death",
        "player_hurt",
        "bomb_planted",
        "flashbang_detonate",
        "smokegrenade_detonate",
        "inferno_startburn",
        "hegrenade_detonate",
    ]
    event_map: Dict[str, List[Dict[str, Any]]] = {name: [] for name in want_events}
    try:
        batched = parser.parse_events(want_events, player=["team_num", "team_name"])
        for ev_name, df in batched:
            event_map[str(ev_name)] = _df_to_records(df)
    except Exception:
        # Fallback per-event if any event is absent in a particular demo build
        event_map["player_death"] = _parse_event_safe(parser, "player_death", player_props=["team_num", "team_name"])
        event_map["player_hurt"] = _parse_event_safe(parser, "player_hurt", player_props=["team_num"])
        for ev_name in want_events[2:]:
            event_map[ev_name] = _parse_event_safe(parser, ev_name)

    deaths_raw = event_map["player_death"]
    hurts_raw = event_map["player_hurt"]
    plants_raw = event_map["bomb_planted"]
    utility_events_raw: List[Dict[str, Any]] = []
    for ev_name in ("flashbang_detonate", "smokegrenade_detonate", "inferno_startburn", "hegrenade_detonate"):
        utility_events_raw.extend(event_map[ev_name])

    if not rounds_meta:
        max_t = max([_safe_int(d.get("tick"), 0) for d in deaths_raw] + [1280])
        rounds_meta = [{"round_num": 1, "start_tick": 0, "freeze_end_tick": 0, "end_tick": max_t, "winner": ""}]

    sorted_rounds = sorted(rounds_meta, key=lambda r: int(r.get("round_num", 0)))

    def _find_round_num(tick: int) -> Optional[int]:
        for r in sorted_rounds:
            st = int(r.get("start_tick", 0))
            et = int(r.get("end_tick", 0))
            if st <= tick <= et + int(tickrate * 4):
                return int(r["round_num"])
        return None

    # Index events per round
    deaths_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    hurts_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    plant_by_round: Dict[int, Dict[str, Any]] = {}
    util_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)

    for d in deaths_raw:
        tk = _safe_int(d.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is None:
            continue
        deaths_by_round[rnum].append(
            {
                "tick": tk,
                "attacker": str(d.get("attacker_name") or ""),
                "attacker_steamid": str(d.get("attacker_steamid") or ""),
                "victim": str(d.get("user_name") or ""),
                "victim_steamid": str(d.get("user_steamid") or ""),
                "attacker_team": normalize_team(
                    d.get("attacker_team_num") if d.get("attacker_team_num") is not None else d.get("attacker_team_name")
                ),
                "victim_team": normalize_team(
                    d.get("user_team_num") if d.get("user_team_num") is not None else d.get("user_team_name")
                ),
            }
        )

    for h in hurts_raw:
        tk = _safe_int(h.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is None:
            continue
        hurts_by_round[rnum].append(
            {
                "tick": tk,
                "attacker": str(h.get("attacker_name") or ""),
                "attacker_steamid": str(h.get("attacker_steamid") or ""),
                "victim": str(h.get("user_name") or ""),
                "victim_steamid": str(h.get("user_steamid") or ""),
                "attacker_team": normalize_team(h.get("attacker_team_num")),
                "victim_team": normalize_team(h.get("user_team_num")),
                "dmg": min(100, max(0, _safe_int(h.get("dmg_health"), 0))),
            }
        )

    for pl in plants_raw:
        tk = _safe_int(pl.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is not None and rnum not in plant_by_round:
            plant_by_round[rnum] = {
                "tick": tk,
                "steamid": str(pl.get("user_steamid") or ""),
                "name": str(pl.get("user_name") or ""),
            }

    for u in utility_events_raw:
        tk = _safe_int(u.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is None:
            continue
        util_by_round[rnum].append(
            {
                "tick": tk,
                "steamid": str(u.get("user_steamid") or ""),
                "name": str(u.get("user_name") or ""),
            }
        )

    # Collect sampled ticks across all rounds in a single batched parse_ticks call
    sample_step = 16  # 0.25s intervals
    wanted_ticks: Set[int] = set()
    round_sample_ticks: Dict[int, List[int]] = {}
    for r in sorted_rounds:
        rnum = int(r["round_num"])
        start_t = int(r.get("start_tick", 0))
        freeze_t = int(r.get("freeze_end_tick") or start_t)
        end_t = int(r.get("end_tick") or freeze_t + tickrate)
        ticks = list(range(freeze_t, max(freeze_t, end_t) + 1, sample_step))
        if not ticks or ticks[-1] != end_t:
            ticks.append(end_t)
        round_sample_ticks[rnum] = ticks
        wanted_ticks.update(ticks)
        for d in deaths_by_round.get(rnum, []):
            wanted_ticks.add(d["tick"])
        if rnum in plant_by_round:
            wanted_ticks.add(plant_by_round[rnum]["tick"])

    sorted_wanted = sorted(wanted_ticks)
    prop_sets = [
        ["X", "Y", "is_alive", "team_num", "last_place_name", "active_weapon_name", "has_c4"],
        ["X", "Y", "is_alive", "team_num", "last_place_name", "active_weapon_name"],
        ["X", "Y", "is_alive", "team_num"],
    ]
    tick_rows: List[Dict[str, Any]] = []
    if sorted_wanted:
        for props in prop_sets:
            try:
                df = parser.parse_ticks(props, ticks=sorted_wanted)
                tick_rows = _df_to_records(df)
                break
            except Exception:
                continue

    snaps_by_tick: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    all_coords: List[Tuple[float, float]] = []
    player_name_by_sid: Dict[str, str] = {}

    for row in tick_rows:
        tk = _safe_int(row.get("tick"), -1)
        if tk < 0:
            continue
        xv = row.get("X")
        yv = row.get("Y")
        if xv is None or yv is None:
            continue
        xf = _safe_float(xv, 0.0)
        yf = _safe_float(yv, 0.0)
        team = normalize_team(row.get("team_num"))
        if team not in ("CT", "T"):
            continue
        alive = _safe_bool(row.get("is_alive"))
        sid = str(row.get("steamid") or "").strip()
        name = str(row.get("name") or sid).strip()
        if not sid:
            sid = name
        if sid and name:
            player_name_by_sid[sid] = name
        if alive and (xf != 0.0 or yf != 0.0):
            all_coords.append((xf, yf))
        snaps_by_tick[tk].append(
            {
                "tick": tk,
                "steamid": sid,
                "name": name,
                "team": team,
                "x": xf,
                "y": yf,
                "alive": alive,
                "place": str(row.get("last_place_name") or ""),
                "has_c4": _safe_bool(row.get("has_c4")),
            }
        )

    match_bounds = _compute_bounds(all_coords, map_name)

    # Track half1 T roster to accurately separate Half 1 vs Half 2 teams
    half1_t_roster: Set[str] = set()

    # Aggregators keyed by (half, steamid)
    player_agg: Dict[Tuple[int, str], Dict[str, Any]] = {}

    def _ensure_agg(half: int, sid: str, name: str) -> Dict[str, Any]:
        key = (half, sid)
        if key not in player_agg:
            player_agg[key] = {
                "steamid": sid,
                "name": name or player_name_by_sid.get(sid, sid),
                "half": half,
                "half_label": "上半场 T" if half == 1 else "下半场 T",
                "t_rounds": 0,
                "role_counts": {"entry": 0, "trade": 0, "support": 0, "lurker": 0, "flex": 0},
                "lurk_rounds": 0,
                "lurk_wins": 0,
                "non_lurk_rounds": 0,
                "non_lurk_wins": 0,
                "dist_list": [],
                "solo_pct_list": [],
                "pack_impact_scores": [],
                "win_impact_scores": [],
                "tumor_indices": [],
                "ct_pinned_list": [],
                "flank_cutoff_kills": 0,
                "impact_kills": 0,
                "exit_garbage_kills": 0,
                "solo_early_deaths": 0,
                "pack_wiped_still_far_count": 0,
                "sync_lags": [],
                "pack_help_hits": 0,
                "late_clutch_attempts": 0,
                "late_clutch_wins": 0,
                "utility_for_pack": 0,
                "highlight_lurk_rounds": [],
                "problem_lurk_rounds": [],
            }
        elif name and not player_agg[key]["name"]:
            player_agg[key]["name"] = name
        return player_agg[key]

    round_outputs: List[Dict[str, Any]] = []
    t_wins_total = 0
    lurk_rounds_team_total = 0
    lurk_rounds_team_wins = 0
    non_lurk_rounds_team_total = 0
    non_lurk_rounds_team_wins = 0

    for r in sorted_rounds:
        rnum = int(r["round_num"])
        start_t = int(r.get("start_tick", 0))
        freeze_t = int(r.get("freeze_end_tick") or start_t)
        end_t = int(r.get("end_tick") or freeze_t + tickrate)
        winner = normalize_team(r.get("winner"))
        t_won = winner == "T"
        if t_won:
            t_wins_total += 1

        r_ticks = round_sample_ticks.get(rnum, [])
        r_deaths = sorted(deaths_by_round.get(rnum, []), key=lambda x: x["tick"])
        r_hurts = hurts_by_round.get(rnum, [])
        r_plant = plant_by_round.get(rnum)
        r_utils = util_by_round.get(rnum, [])

        # Identify T players participating in this round
        t_roster: Dict[str, str] = {}
        for tk in r_ticks[:4]:
            for sn in snaps_by_tick.get(tk, []):
                if sn["team"] == "T":
                    t_roster[sn["steamid"]] = sn["name"]
        for d in r_deaths:
            if d["attacker_team"] == "T" and (d["attacker_steamid"] or d["attacker"]):
                sid = d["attacker_steamid"] or d["attacker"]
                t_roster.setdefault(sid, d["attacker"] or sid)
            if d["victim_team"] == "T" and (d["victim_steamid"] or d["victim"]):
                sid = d["victim_steamid"] or d["victim"]
                t_roster.setdefault(sid, d["victim"] or sid)

        if not t_roster:
            continue

        t_sids_set = set(t_roster.keys())
        if not half1_t_roster:
            half1_t_roster = set(t_sids_set)
            half = 1
        else:
            overlap = len(t_sids_set & half1_t_roster)
            half = 1 if overlap >= max(1, len(t_sids_set) // 2) else 2
        half_label = "上半场 T" if half == 1 else "下半场 T"

        # Per-player round trackers
        p_paths: Dict[str, List[Dict[str, Any]]] = {sid: [] for sid in t_roster}
        p_dists_to_pack: Dict[str, List[float]] = {sid: [] for sid in t_roster}
        p_solo_ticks: Dict[str, int] = {sid: 0 for sid in t_roster}
        p_active_ticks: Dict[str, int] = {sid: 0 for sid in t_roster}
        p_lead_ticks: Dict[str, int] = {sid: 0 for sid in t_roster}
        p_trade_dist_ticks: Dict[str, int] = {sid: 0 for sid in t_roster}
        p_places: Dict[str, Counter[str]] = {sid: Counter() for sid in t_roster}
        pack_places: Counter[str] = Counter()
        pack_sizes: List[int] = []
        pack_centroid_path: List[Dict[str, Any]] = []
        centroid_by_tick: Dict[int, Tuple[float, float]] = {}
        pack_members_by_tick: Dict[int, Set[str]] = {}

        # Per-player death ticks
        death_tick_by_sid: Dict[str, int] = {}
        for d in r_deaths:
            vsid = d["victim_steamid"] or d["victim"]
            if vsid in t_roster and vsid not in death_tick_by_sid:
                death_tick_by_sid[vsid] = d["tick"]

        # Skip initial 2.5s spawn clustering when evaluating solo/lurking
        active_start_tick = freeze_t + int(2.5 * tickrate)
        plant_tick = r_plant["tick"] if r_plant else None

        for tk in r_ticks:
            snaps = snaps_by_tick.get(tk, [])
            alive_t: Dict[str, Dict[str, Any]] = {}
            alive_ct: List[Dict[str, Any]] = []
            for sn in snaps:
                if not sn["alive"]:
                    continue
                if sn["team"] == "T":
                    alive_t[sn["steamid"]] = sn
                elif sn["team"] == "CT":
                    alive_ct.append(sn)

            if not alive_t:
                continue

            t_pos = {sid: (sn["x"], sn["y"]) for sid, sn in alive_t.items()}
            pack_members, centroid = cluster_main_pack(t_pos, link_dist_m=18.0)
            centroid_by_tick[tk] = centroid
            pack_members_by_tick[tk] = pack_members

            if len(alive_t) >= 2:
                pack_sizes.append(len(pack_members))
                pack_centroid_path.append(
                    {"tick": tk, "x": round(centroid[0], 1), "y": round(centroid[1], 1)}
                )
                for pmid in pack_members:
                    pl = alive_t[pmid]["place"]
                    if pl:
                        pack_places[pl] += 1

            # Determine CT centroid for "frontmost toward CT" lead metric
            if alive_ct:
                ct_cx = sum(c["x"] for c in alive_ct) / len(alive_ct)
                ct_cy = sum(c["y"] for c in alive_ct) / len(alive_ct)
                ct_center = (ct_cx, ct_cy)
            else:
                ct_center = None

            # Find frontmost pack member toward CT
            lead_sid: Optional[str] = None
            if ct_center is not None and len(pack_members) >= 2:
                lead_sid = min(pack_members, key=lambda sid: _dist_m(t_pos[sid], ct_center))

            # Evaluate solo & pack distances during active phase (>=3 T alive, after initial spawn dispersion)
            is_active_eval = tk >= active_start_tick and len(alive_t) >= 3 and (plant_tick is None or tk <= plant_tick + int(6 * tickrate))

            # Pack dominant place at this tick
            tick_pack_places = {alive_t[p]["place"] for p in pack_members if alive_t[p]["place"]}

            for sid, sn in alive_t.items():
                if sid not in p_paths:
                    continue
                pos = (sn["x"], sn["y"])
                if sn["place"]:
                    p_places[sid][sn["place"]] += 1

                # Distance to nearest alive teammate & pack centroid
                other_dists = [_dist_m(pos, t_pos[o]) for o in alive_t if o != sid]
                nearest_tm = min(other_dists) if other_dists else 0.0
                dist_centroid = _dist_m(pos, centroid)

                is_solo_tick = False
                if is_active_eval and len(pack_members) >= 2:
                    p_active_ticks[sid] += 1
                    p_dists_to_pack[sid].append(dist_centroid)
                    distinct_place = bool(sn["place"] and tick_pack_places and sn["place"] not in tick_pack_places)
                    if (nearest_tm >= 16.0 and dist_centroid >= 22.0) or (
                        sid not in pack_members and dist_centroid >= 20.0 and distinct_place
                    ):
                        is_solo_tick = True
                        p_solo_ticks[sid] += 1

                    if sid == lead_sid:
                        p_lead_ticks[sid] += 1
                    elif lead_sid is not None and sid in pack_members:
                        d_to_lead = _dist_m(pos, t_pos[lead_sid])
                        if 3.0 <= d_to_lead <= 13.0:
                            p_trade_dist_ticks[sid] += 1

                p_paths[sid].append(
                    {
                        "tick": tk,
                        "x": round(sn["x"], 1),
                        "y": round(sn["y"], 1),
                        "solo": is_solo_tick,
                    }
                )

        # Compute combat stats per T player in this round
        kills_by_sid: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        dmg_by_sid: Dict[str, int] = defaultdict(int)
        util_cnt_by_sid: Dict[str, int] = defaultdict(int)
        trade_event_sids: Set[str] = set()

        for d in r_deaths:
            asid = d["attacker_steamid"] or d["attacker"]
            vsid = d["victim_steamid"] or d["victim"]
            if d["attacker_team"] == "T" and d["victim_team"] == "CT" and asid in t_roster:
                kills_by_sid[asid].append(d)
                # Check if this kill traded a teammate who died within prior 4s
                for prev_d in r_deaths:
                    if prev_d["victim_team"] == "T" and 0 < d["tick"] - prev_d["tick"] <= int(4.0 * tickrate):
                        if (prev_d["attacker_steamid"] and prev_d["attacker_steamid"] == d["victim_steamid"]) or (
                            prev_d["attacker"] and prev_d["attacker"] == d["victim"]
                        ):
                            trade_event_sids.add(asid)
                            break

        for h in r_hurts:
            asid = h["attacker_steamid"] or h["attacker"]
            if h["attacker_team"] == "T" and h["victim_team"] == "CT" and asid in t_roster:
                dmg_by_sid[asid] += h["dmg"]

        for u in r_utils:
            usid = u["steamid"] or u["name"]
            if usid in t_roster:
                util_cnt_by_sid[usid] += 1

        # Determine opening duel participant (first death of the round involving a T player)
        opening_t_sids: Set[str] = set()
        if r_deaths:
            fd = r_deaths[0]
            if fd["attacker_team"] == "T":
                opening_t_sids.add(fd["attacker_steamid"] or fd["attacker"])
            if fd["victim_team"] == "T":
                opening_t_sids.add(fd["victim_steamid"] or fd["victim"])

        # Build role classification inputs
        role_inputs: Dict[str, Dict[str, Any]] = {}
        for sid in t_roster:
            act = max(1, p_active_ticks[sid])
            dists = p_dists_to_pack[sid]
            avg_d = round(sum(dists) / len(dists), 1) if dists else 0.0
            max_d = round(max(dists), 1) if dists else 0.0
            solo_pct = round(p_solo_ticks[sid] * 100.0 / act, 1) if p_active_ticks[sid] > 0 else 0.0
            role_inputs[sid] = {
                "avg_dist_to_pack_m": avg_d,
                "max_dist_to_pack_m": max_d,
                "solo_time_pct": solo_pct,
                "lead_ratio": p_lead_ticks[sid] / float(act),
                "trade_support_ratio": p_trade_dist_ticks[sid] / float(act),
                "took_pack_opening": sid in opening_t_sids and solo_pct < 40.0,
                "had_trade_event": sid in trade_event_sids,
                "utility_count": util_cnt_by_sid[sid],
                "planted_bomb": bool(r_plant and (r_plant["steamid"] == sid or r_plant["name"] == t_roster[sid])),
            }

        assigned_roles = classify_round_roles(role_inputs)
        lurker_sids = [sid for sid, rl in assigned_roles.items() if rl == "lurker"]
        pack_sids = [sid for sid, rl in assigned_roles.items() if rl != "lurker"]

        # Determine pack_execute_tick (when Main Pack initiates major fight or plants)
        pack_contact_ticks: List[int] = []
        for d in r_deaths:
            asid = d["attacker_steamid"] or d["attacker"]
            vsid = d["victim_steamid"] or d["victim"]
            if asid in pack_sids or vsid in pack_sids:
                pack_contact_ticks.append(d["tick"])
        for h in r_hurts:
            asid = h["attacker_steamid"] or h["attacker"]
            vsid = h["victim_steamid"] or h["victim"]
            if h["dmg"] >= 25 and (asid in pack_sids or vsid in pack_sids):
                pack_contact_ticks.append(h["tick"])
        if plant_tick is not None:
            pack_contact_ticks.append(plant_tick)

        pack_execute_tick = min(pack_contact_ticks) if pack_contact_ticks else (freeze_t + max(1, (end_t - freeze_t) // 2))

        # Helper to look up nearest sampled centroid & player pos at any tick
        def _nearest_centroid(tk: int) -> Tuple[float, float]:
            if tk in centroid_by_tick:
                return centroid_by_tick[tk]
            if not centroid_by_tick:
                return (0.0, 0.0)
            best_t = min(centroid_by_tick.keys(), key=lambda t: abs(t - tk))
            return centroid_by_tick[best_t]

        def _player_pos_at(sid: str, tk: int) -> Optional[Tuple[float, float]]:
            # Check exact tick first
            for sn in snaps_by_tick.get(tk, []):
                if sn["steamid"] == sid:
                    return (sn["x"], sn["y"])
            pts = p_paths.get(sid)
            if not pts:
                return None
            nearest = min(pts, key=lambda p: abs(p["tick"] - tk))
            return (float(nearest["x"]), float(nearest["y"]))

        # Compute detailed lurk metrics for each lurker in this round
        t_deaths_chron = sorted(
            [d for d in r_deaths if d["victim_team"] == "T"],
            key=lambda x: x["tick"],
        )

        player_roles_out: List[Dict[str, Any]] = []
        lurker_names_out: List[str] = []
        round_lurk_tumors: List[int] = []

        for sid, pname in t_roster.items():
            role = assigned_roles.get(sid, "flex")
            rm = role_inputs[sid]
            is_lurker = role == "lurker"
            survived = sid not in death_tick_by_sid
            p_kills = kills_by_sid.get(sid, [])
            p_dmg = dmg_by_sid.get(sid, 0)
            p_zone = (
                format_callout_name(p_places[sid].most_common(1)[0][0])
                if p_places[sid]
                else (
                    format_callout_name("", p_paths[sid][len(p_paths[sid]) // 2]["x"], p_paths[sid][len(p_paths[sid]) // 2]["y"], match_bounds)
                    if p_paths[sid]
                    else "未知区域"
                )
            )

            agg = _ensure_agg(half, sid, pname)
            agg["t_rounds"] += 1
            agg["role_counts"][role] = agg["role_counts"].get(role, 0) + 1
            agg["dist_list"].append(rm["avg_dist_to_pack_m"])
            agg["solo_pct_list"].append(rm["solo_time_pct"])
            if not is_lurker:
                agg["utility_for_pack"] += rm["utility_count"]
                agg["non_lurk_rounds"] += 1
                if t_won:
                    agg["non_lurk_wins"] += 1

            lurk_detail: Optional[Dict[str, Any]] = None
            if is_lurker:
                lurker_names_out.append(pname)
                agg["lurk_rounds"] += 1
                if t_won:
                    agg["lurk_wins"] += 1

                lurk_death_t = death_tick_by_sid.get(sid)

                # Teammate deaths before this player (excluding self)
                tm_deaths = [d for d in t_deaths_chron if (d["victim_steamid"] or d["victim"]) != sid]
                wipe_tick: Optional[int] = tm_deaths[2]["tick"] if len(tm_deaths) >= 3 else None

                # Late clutch check (last T alive vs >=2 CT)
                if len(tm_deaths) >= max(2, len(t_roster) - 1):
                    last_tm_death_t = tm_deaths[-1]["tick"]
                    if lurk_death_t is None or lurk_death_t > last_tm_death_t:
                        # Count alive CTs at last_tm_death_t
                        ct_dead_before = sum(
                            1 for d in r_deaths if d["victim_team"] == "CT" and d["tick"] <= last_tm_death_t
                        )
                        if (5 - ct_dead_before) >= 2:
                            agg["late_clutch_attempts"] += 1
                            if t_won:
                                agg["late_clutch_wins"] += 1

                # 1. CT Pinned Count around pack_execute_tick (+/- 5s):
                # Require CT to stay within <=22m of lurker & clearly closer to lurker than T pack for >=3 ticks (0.75s)
                ct_pin_ticks: Counter[str] = Counter()
                pin_win_start = pack_execute_tick - int(5.0 * tickrate)
                pin_win_end = pack_execute_tick + int(5.0 * tickrate)
                for tk in r_ticks:
                    if not (pin_win_start <= tk <= pin_win_end):
                        continue
                    if lurk_death_t is not None and tk > lurk_death_t:
                        break
                    snaps = snaps_by_tick.get(tk, [])
                    l_snap = next((s for s in snaps if s["steamid"] == sid and s["alive"]), None)
                    if not l_snap:
                        continue
                    l_pos = (l_snap["x"], l_snap["y"])
                    p_cent = _nearest_centroid(tk)
                    for sn in snaps:
                        if sn["team"] == "CT" and sn["alive"]:
                            ct_pos = (sn["x"], sn["y"])
                            d_lurk = _dist_m(ct_pos, l_pos)
                            d_pack = _dist_m(ct_pos, p_cent)
                            if d_lurk <= 22.0 and d_lurk + 4.0 < d_pack:
                                ct_pin_ticks[sn["steamid"]] += 1
                ct_pinned_count = sum(1 for _, cnt in ct_pin_ticks.items() if cnt >= 3)

                # 2. Classify lurker kills: impact vs flank vs exit_garbage
                impact_kills = 0
                flank_kills = 0
                exit_garbage_kills = 0
                for k in p_kills:
                    kt = k["tick"]
                    k_pos = _player_pos_at(sid, kt)
                    p_cent = _nearest_centroid(kt)
                    d_from_pack = _dist_m(k_pos, p_cent) if k_pos else rm["avg_dist_to_pack_m"]
                    is_exit = bool(
                        not t_won
                        and wipe_tick is not None
                        and kt > wipe_tick + int(2.0 * tickrate)
                        and d_from_pack >= 18.0
                    )
                    if is_exit:
                        exit_garbage_kills += 1
                    else:
                        impact_kills += 1
                        if d_from_pack >= 16.0 or kt >= pack_execute_tick - int(3.0 * tickrate):
                            flank_kills += 1

                # 3. Sync lag relative to pack_execute_tick
                lurk_action_ticks: List[int] = []
                for k in p_kills:
                    if k["tick"] >= pack_execute_tick - int(4.0 * tickrate):
                        lurk_action_ticks.append(k["tick"])
                for h in r_hurts:
                    asid = h["attacker_steamid"] or h["attacker"]
                    vsid = h["victim_steamid"] or h["victim"]
                    if (asid == sid or vsid == sid) and h["tick"] >= pack_execute_tick - int(4.0 * tickrate):
                        lurk_action_ticks.append(h["tick"])
                if lurk_death_t is not None and lurk_death_t >= pack_execute_tick - int(4.0 * tickrate):
                    lurk_action_ticks.append(lurk_death_t)
                # Or lurker closed within <=16m of pack centroid after execute
                for pt in p_paths[sid]:
                    if pt["tick"] >= pack_execute_tick:
                        c_pt = _nearest_centroid(pt["tick"])
                        if _dist_m((pt["x"], pt["y"]), c_pt) <= 16.0:
                            lurk_action_ticks.append(pt["tick"])
                            break

                if lurk_action_ticks:
                    first_act = min(lurk_action_ticks)
                    sync_lag_sec: Optional[float] = max(0.0, (first_act - pack_execute_tick) / float(tickrate))
                else:
                    sync_lag_sec = None

                # 4. Pack wiped while lurker still far away (>=24m) with 0 impact & 0 CT pinned
                pack_wiped_while_far = False
                if wipe_tick is not None and (lurk_death_t is None or lurk_death_t > wipe_tick):
                    l_pos_w = _player_pos_at(sid, wipe_tick)
                    c_w = _nearest_centroid(wipe_tick)
                    if l_pos_w is not None:
                        d_at_wipe = _dist_m(l_pos_w, c_w)
                        kills_before_wipe = sum(1 for k in p_kills if k["tick"] <= wipe_tick)
                        if d_at_wipe >= 24.0 and kills_before_wipe == 0 and ct_pinned_count == 0:
                            pack_wiped_while_far = True

                # 5. Solo early death (<30s, 0 kills, <40 dmg, far from pack)
                solo_early_death = False
                if lurk_death_t is not None and (lurk_death_t - freeze_t) < int(30.0 * tickrate):
                    if len(p_kills) == 0 and p_dmg < 40:
                        l_pos_d = _player_pos_at(sid, lurk_death_t)
                        c_d = _nearest_centroid(lurk_death_t)
                        if l_pos_d is None or _dist_m(l_pos_d, c_d) >= 18.0:
                            solo_early_death = True

                lurk_detail = evaluate_lurk_round(
                    ct_pinned_count=ct_pinned_count,
                    flank_kills=flank_kills,
                    impact_kills=impact_kills,
                    exit_garbage_kills=exit_garbage_kills,
                    sync_lag_sec=sync_lag_sec,
                    pack_wiped_while_far=pack_wiped_while_far,
                    solo_early_death=solo_early_death,
                    t_won=t_won,
                    lurker_damage=p_dmg,
                    avg_dist_to_pack_m=rm["avg_dist_to_pack_m"],
                )

                round_lurk_tumors.append(lurk_detail["tumor_index"])
                agg["pack_impact_scores"].append(lurk_detail["pack_impact_score"])
                agg["win_impact_scores"].append(lurk_detail["win_impact_score"])
                agg["tumor_indices"].append(lurk_detail["tumor_index"])
                agg["ct_pinned_list"].append(ct_pinned_count)
                agg["flank_cutoff_kills"] += flank_kills
                agg["impact_kills"] += impact_kills
                agg["exit_garbage_kills"] += exit_garbage_kills
                if solo_early_death:
                    agg["solo_early_deaths"] += 1
                if pack_wiped_while_far:
                    agg["pack_wiped_still_far_count"] += 1
                if sync_lag_sec is not None:
                    agg["sync_lags"].append(sync_lag_sec)
                if ct_pinned_count >= 1 or impact_kills >= 1 or (sync_lag_sec is not None and sync_lag_sec <= 6.0):
                    agg["pack_help_hits"] += 1
                if lurk_detail["tumor_index"] < 32:
                    agg["highlight_lurk_rounds"].append(rnum)
                elif lurk_detail["tumor_index"] >= 58:
                    agg["problem_lurk_rounds"].append(rnum)

            player_roles_out.append(
                {
                    "steamid": sid,
                    "name": pname,
                    "role": role,
                    "role_label": ROLE_LABELS.get(role, role),
                    "zone": p_zone,
                    "survived": survived,
                    "kills": len(p_kills),
                    "deaths": 0 if survived else 1,
                    "damage": p_dmg,
                    "avg_dist_to_pack_m": rm["avg_dist_to_pack_m"],
                    "max_dist_to_pack_m": rm["max_dist_to_pack_m"],
                    "solo_time_pct": rm["solo_time_pct"],
                    "is_lurker": is_lurker,
                    "path": p_paths[sid],
                    "lurk_detail": lurk_detail,
                }
            )

        # Sort round roles: lurker first (for quick review), then entry -> trade -> support -> flex
        role_order = {"lurker": 0, "entry": 1, "trade": 2, "support": 3, "flex": 4}
        player_roles_out.sort(key=lambda pr: (role_order.get(pr["role"], 9), -pr["kills"], pr["name"]))

        has_lurker = len(lurker_names_out) > 0
        if has_lurker:
            lurk_rounds_team_total += 1
            if t_won:
                lurk_rounds_team_wins += 1
        else:
            non_lurk_rounds_team_total += 1
            if t_won:
                non_lurk_rounds_team_wins += 1

        pack_zone = (
            format_callout_name(pack_places.most_common(1)[0][0])
            if pack_places
            else (
                format_callout_name("", pack_centroid_path[len(pack_centroid_path) // 2]["x"], pack_centroid_path[len(pack_centroid_path) // 2]["y"], match_bounds)
                if pack_centroid_path
                else "主战场"
            )
        )
        avg_pack_size = int(round(sum(pack_sizes) / len(pack_sizes))) if pack_sizes else len(pack_sids)

        if not has_lurker:
            round_verdict = "全员抱团协同推进"
            round_summary = f"大部队（{avg_pack_size}人）主攻 {pack_zone}，全员保持紧凑推进，本回合 T 侧{'获胜' if t_won else '失利'}。"
        else:
            max_ti = max(round_lurk_tumors) if round_lurk_tumors else 0
            if max_ti >= 70:
                round_verdict = "自由人严重脱节（瘤子预警）"
            elif max_ti >= 50:
                round_verdict = "自由人同步偏慢"
            elif max_ti < 28:
                round_verdict = "黄金自由人高效牵制"
            else:
                round_verdict = "常规分推单摸"
            l_names = "、".join(lurker_names_out)
            round_summary = (
                f"大部队（{avg_pack_size}人）主攻 {pack_zone}，{l_names} 担任自由人走单（{round_verdict}），本回合 T 侧{'获胜' if t_won else '失利'}。"
            )

        round_outputs.append(
            {
                "round_num": rnum,
                "half": half,
                "half_label": half_label,
                "winner": winner,
                "t_won": t_won,
                "start_tick": start_t,
                "freeze_end_tick": freeze_t,
                "end_tick": end_t,
                "pack_execute_tick": pack_execute_tick,
                "pack_zone": pack_zone,
                "pack_size": max(1, avg_pack_size),
                "has_lurker": has_lurker,
                "lurker_names": lurker_names_out,
                "round_verdict": round_verdict,
                "bounds": match_bounds,
                "pack_centroid_path": pack_centroid_path,
                "player_roles": player_roles_out,
                "round_summary": round_summary,
            }
        )

    # ------------------------------------------------------------------
    # Build Player Summaries & Team Summary
    # ------------------------------------------------------------------
    players_out: List[Dict[str, Any]] = []
    tumor_alert_players: List[Dict[str, Any]] = []

    for (_half, _sid), agg in player_agg.items():
        t_rounds = max(1, agg["t_rounds"])
        lurk_rounds = agg["lurk_rounds"]
        non_lurk_rounds = agg["non_lurk_rounds"]
        lurk_rate_pct = round(lurk_rounds * 100.0 / t_rounds, 1)
        avg_dist = round(sum(agg["dist_list"]) / len(agg["dist_list"]), 1) if agg["dist_list"] else 0.0
        avg_solo_pct = round(sum(agg["solo_pct_list"]) / len(agg["solo_pct_list"]), 1) if agg["solo_pct_list"] else 0.0

        lurk_wr = round(agg["lurk_wins"] * 100.0 / lurk_rounds, 1) if lurk_rounds > 0 else None
        non_lurk_wr = round(agg["non_lurk_wins"] * 100.0 / non_lurk_rounds, 1) if non_lurk_rounds > 0 else None
        win_delta = round(lurk_wr - non_lurk_wr, 1) if (lurk_wr is not None and non_lurk_wr is not None) else None

        rc = agg["role_counts"]
        primary_role = max(rc.items(), key=lambda kv: (kv[1], kv[0] == "lurker"))[0]

        if lurk_rounds > 0:
            pack_impact = _clamp_int(sum(agg["pack_impact_scores"]) / len(agg["pack_impact_scores"]))
            win_impact = _clamp_int(sum(agg["win_impact_scores"]) / len(agg["win_impact_scores"]))
            base_ti = sum(agg["tumor_indices"]) / len(agg["tumor_indices"])
            if win_delta is not None and lurk_rounds >= 2 and non_lurk_rounds >= 1:
                if win_delta <= -20.0:
                    base_ti += 8.0
                elif win_delta >= 20.0:
                    base_ti -= 6.0
            tumor_index = _clamp_int(base_ti)
            lurk_value = _clamp_int(pack_impact * 0.42 + win_impact * 0.33 + (100 - tumor_index) * 0.25)
        else:
            pack_impact = 78
            win_impact = _clamp_int(50.0 + (non_lurk_wr or 50.0) * 0.4)
            tumor_index = 0
            lurk_value = 78

        verdict_level, verdict_label = classify_lurker_verdict(lurk_rounds, tumor_index)

        metrics_out = {
            "ct_pinned_avg": round(sum(agg["ct_pinned_list"]) / len(agg["ct_pinned_list"]), 2) if agg["ct_pinned_list"] else 0.0,
            "flank_cutoff_kills": agg["flank_cutoff_kills"],
            "impact_kills": agg["impact_kills"],
            "exit_garbage_kills": agg["exit_garbage_kills"],
            "solo_early_deaths": agg["solo_early_deaths"],
            "pack_wiped_still_far_count": agg["pack_wiped_still_far_count"],
            "avg_sync_lag_sec": round(sum(agg["sync_lags"]) / len(agg["sync_lags"]), 1) if agg["sync_lags"] else None,
            "pack_first_contact_help_pct": round(agg["pack_help_hits"] * 100.0 / lurk_rounds, 1) if lurk_rounds > 0 else 100.0,
            "late_clutch_attempts": agg["late_clutch_attempts"],
            "late_clutch_wins": agg["late_clutch_wins"],
            "utility_for_pack": agg["utility_for_pack"],
        }

        pack_eff, win_eff, tumor_diag, sugs = _build_player_narratives(
            name=agg["name"],
            lurk_rounds=lurk_rounds,
            t_rounds=agg["t_rounds"],
            verdict_level=verdict_level,
            tumor_index=tumor_index,
            pack_impact_score=pack_impact,
            win_impact_score=win_impact,
            lurk_wr=lurk_wr,
            non_lurk_wr=non_lurk_wr,
            win_rate_delta=win_delta,
            metrics=metrics_out,
            avg_dist_m=avg_dist,
            problem_rounds=agg["problem_lurk_rounds"],
        )

        if lurk_rounds >= 1 and tumor_index >= 55:
            reason_parts = []
            if metrics_out["pack_wiped_still_far_count"] > 0:
                reason_parts.append(f"正面死光仍在远端 {metrics_out['pack_wiped_still_far_count']} 次")
            if metrics_out["solo_early_deaths"] > 0:
                reason_parts.append(f"走单白给 {metrics_out['solo_early_deaths']} 次")
            if metrics_out["ct_pinned_avg"] < 0.5:
                reason_parts.append(f"场均仅牵制 {metrics_out['ct_pinned_avg']:.2f} 名 CT")
            if metrics_out["exit_garbage_kills"] > 0:
                reason_parts.append(f"保枪垃圾杀 {metrics_out['exit_garbage_kills']} 次")
            if not reason_parts:
                reason_parts.append(f"走单 {lurk_rounds} 回合与正面大部队同步偏慢")
            tumor_alert_players.append(
                {
                    "steamid": agg["steamid"],
                    "name": agg["name"],
                    "half": agg["half"],
                    "tumor_index": tumor_index,
                    "verdict": verdict_label,
                    "reason": "，".join(reason_parts),
                }
            )

        players_out.append(
            {
                "steamid": agg["steamid"],
                "name": agg["name"],
                "half": agg["half"],
                "half_label": agg["half_label"],
                "t_rounds": agg["t_rounds"],
                "primary_role": primary_role,
                "primary_role_label": ROLE_LABELS.get(primary_role, primary_role),
                "role_counts": rc,
                "lurk_rounds": lurk_rounds,
                "lurk_rate_pct": lurk_rate_pct,
                "avg_dist_to_pack_m": avg_dist,
                "solo_time_pct": avg_solo_pct,
                "lurk_round_win_rate": lurk_wr,
                "non_lurk_round_win_rate": non_lurk_wr,
                "win_rate_delta": win_delta,
                "pack_impact_score": pack_impact,
                "win_impact_score": win_impact,
                "lurk_value_score": lurk_value,
                "tumor_index": tumor_index,
                "verdict_level": verdict_level,
                "verdict_label": verdict_label,
                "metrics": metrics_out,
                "pack_effect_summary": pack_eff,
                "win_effect_summary": win_eff,
                "tumor_diagnosis": tumor_diag,
                "suggestions": sugs,
                "highlight_lurk_rounds": agg["highlight_lurk_rounds"],
                "problem_lurk_rounds": agg["problem_lurk_rounds"],
            }
        )

    players_out.sort(key=lambda p: (-p["lurk_rounds"], -p["tumor_index"], p["half"], p["name"]))
    tumor_alert_players.sort(key=lambda a: -a["tumor_index"])

    t_rounds_count = len(round_outputs)
    t_win_rate = round(t_wins_total * 100.0 / t_rounds_count, 1) if t_rounds_count > 0 else 0.0
    lurk_team_wr = round(lurk_rounds_team_wins * 100.0 / lurk_rounds_team_total, 1) if lurk_rounds_team_total > 0 else None
    non_lurk_team_wr = (
        round(non_lurk_rounds_team_wins * 100.0 / non_lurk_rounds_team_total, 1)
        if non_lurk_rounds_team_total > 0
        else None
    )

    primary_lurkers = [p["name"] for p in players_out if p["lurk_rounds"] >= 2][:4]
    if not primary_lurkers:
        primary_lurkers = [p["name"] for p in players_out if p["lurk_rounds"] >= 1][:3]

    if tumor_alert_players:
        top_t = tumor_alert_players[0]
        headline = (
            f"本场共 {t_rounds_count} 个 T 侧回合（胜率 {t_win_rate:.1f}%），"
            f"检测到 {len(tumor_alert_players)} 名走单脱节预警玩家（最高：{top_t['name']} 瘤子指数 {top_t['tumor_index']} · {top_t['verdict']}）。"
        )
    elif lurk_rounds_team_total > 0:
        headline = (
            f"本场共 {t_rounds_count} 个 T 侧回合（胜率 {t_win_rate:.1f}%），其中 {lurk_rounds_team_total} 回合采用自由人分推，"
            f"未发现严重脱离大部队的团队瘤子。"
        )
    else:
        headline = f"本场共 {t_rounds_count} 个 T 侧回合（胜率 {t_win_rate:.1f}%），整体以全员抱团推进为主，团队纪律紧凑。"

    team_suggestions: List[str] = []
    if tumor_alert_players:
        names = "、".join(a["name"] for a in tumor_alert_players[:2])
        team_suggestions.append(
            f"重点与 {names} 对齐进攻同步时间轴：正面大部队投弹发起冲锋前 5 秒自由人必须到达断回防点位，杜绝队友死光仍在远端逛街。"
        )
    if lurk_team_wr is not None and non_lurk_team_wr is not None:
        if lurk_team_wr + 10.0 < non_lurk_team_wr:
            team_suggestions.append(
                f"本场抱团推进胜率（{non_lurk_team_wr:.1f}%）明显高于单摸分推（{lurk_team_wr:.1f}%），建议减少无效单摸、多打 5 人同步爆弹。"
            )
        elif lurk_team_wr > non_lurk_team_wr + 10.0:
            team_suggestions.append(
                f"本场自由人分推回合胜率达 {lurk_team_wr:.1f}%（高于抱团 {non_lurk_team_wr:.1f}%），可继续围绕侧翼拉扯打默认控图。"
            )
    if not team_suggestions:
        team_suggestions.append("T 侧进攻分工清晰，建议结合逐回合 2D 轨迹图复盘关键输局中的爆弹同步与补枪距离。")

    return {
        "demo_id": demo_id,
        "demo_filename": demo_filename,
        "demo_path": os.path.abspath(demo_path),
        "map_name": map_name,
        "tickrate": tickrate,
        "t_rounds_count": t_rounds_count,
        "t_wins_count": t_wins_total,
        "t_win_rate": t_win_rate,
        "team_summary": {
            "primary_lurkers": primary_lurkers,
            "lurk_rounds_total": lurk_rounds_team_total,
            "lurk_team_win_rate": lurk_team_wr,
            "non_lurk_team_win_rate": non_lurk_team_wr,
            "tumor_alert_players": tumor_alert_players,
            "headline": headline,
            "team_suggestions": team_suggestions,
        },
        "players": players_out,
        "rounds": round_outputs,
    }


def export_t_side_markdown(analysis: Dict[str, Any]) -> Dict[str, str]:
    """Render a clean Chinese Markdown report for T-side role & lurker/tumor analysis."""
    map_name = analysis.get("map_name") or "unknown"
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"t_side_lurker_analysis_{map_name}_{stamp}.md"
    ts = analysis.get("team_summary") or {}

    lines: List[str] = [
        f"# CS2 T 侧进攻角色与自由人/瘤子鉴定报告 — {map_name}",
        "",
        f"- **录像文件**: `{analysis.get('demo_filename', '')}`",
        f"- **T 侧战绩**: `{analysis.get('t_wins_count', 0)} / {analysis.get('t_rounds_count', 0)}` 胜（胜率 **{analysis.get('t_win_rate', 0)}%**）",
        f"- **自由人回合胜率**: `{ts.get('lurk_team_win_rate')}%` vs **抱团推进胜率**: `{ts.get('non_lurk_team_win_rate')}%`",
        f"- **核心诊断**: {ts.get('headline', '')}",
        f"- **生成时间**: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        "## 一、瘤子预警与团队建议",
        "",
    ]

    alerts = ts.get("tumor_alert_players") or []
    if alerts:
        for a in alerts:
            lines.append(
                f"- **[瘤子预警] {a['name']}**（{'上半场 T' if a['half'] == 1 else '下半场 T'} · 瘤子指数 **{a['tumor_index']}** · {a['verdict']}）：{a['reason']}"
            )
    else:
        lines.append("- 本场未发现严重脱离大部队的团队瘤子。")

    lines.extend(["", "### 团队战术建议"])
    for s in ts.get("team_suggestions") or []:
        lines.append(f"- {s}")

    lines.extend(
        [
            "",
            "## 二、全队 T 侧角色与自由人价值/瘤子榜",
            "",
            "| 玩家 | 半场 | 主打角色 | 走单回合 | 大部队均距 | 正面作用 | 胜率作用 | 瘤子指数 | 鉴定结果 |",
            "| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        ]
    )
    for p in analysis.get("players") or []:
        lines.append(
            f"| {p['name']} | {p['half_label']} | {p['primary_role_label']} "
            f"| {p['lurk_rounds']}/{p['t_rounds']} ({p['lurk_rate_pct']}%) | {p['avg_dist_to_pack_m']}m "
            f"| {p['pack_impact_score']} | {p['win_impact_score']} | **{p['tumor_index']}** | {p['verdict_label']} |"
        )

    lines.extend(["", "## 三、逐回合 T 侧角色与走单剖析", ""])
    for r in analysis.get("rounds") or []:
        outcome = "T 胜" if r.get("t_won") else "T 负"
        lines.append(f"### R{r['round_num']} ({r['half_label']} · {outcome}) — {r.get('round_verdict', '')}")
        lines.append(f"- {r.get('round_summary', '')}")
        for pr in r.get("player_roles") or []:
            extra = ""
            if pr.get("lurk_detail"):
                ld = pr["lurk_detail"]
                extra = f" | 牵制CT:{ld['ct_pinned_count']} 有效杀:{ld['impact_kills']} 瘤子指数:{ld['tumor_index']} [{ld['round_tag']}] — {ld['diagnosis']}"
            lines.append(
                f"  - `{pr['role_label']}` **{pr['name']}** ({pr['zone']}, K:{pr['kills']} D:{pr['deaths']} DMG:{pr['damage']}, 均距大部队 {pr['avg_dist_to_pack_m']}m, 独行 {pr['solo_time_pct']}%){extra}"
            )
        lines.append("")

    return {"filename": filename, "content": "\n".join(lines) + "\n"}
