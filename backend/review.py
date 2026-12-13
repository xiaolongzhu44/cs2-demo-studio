"""CS2 Match Review & Coaching Analysis Engine (比赛复盘与改进建议).

Analyzes per-round and match-wide:
1. 选位 (Positioning)
2. 行走路线 (Routing)
3. 行走方式 (Movement Mode)
4. 开枪质量 (Shooting Quality)
5. 急停质量 (Counter-Strafe Quality)
and produces data-backed prioritized Chinese coaching advice & Markdown reports.
"""

from __future__ import annotations

import math
import os
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any, Dict, List, Optional, Set, Tuple

try:
    from demoparser2 import DemoParser  # type: ignore
    DEMOPARSER2_AVAILABLE = True
except Exception:  # pragma: no cover
    DemoParser = None  # type: ignore
    DEMOPARSER2_AVAILABLE = False

from backend.highlights import is_knife_weapon, is_zeus_weapon, normalize_team, normalize_weapon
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

# CS2 Source units -> meters conversion (1 inch = 0.0254 m, ~39.37 units/m)
UNITS_TO_METERS = 0.0254

# Precision weapons subject to counter-strafe accuracy evaluation (~34% of weapon max speed in u/s)
PRECISION_WEAPON_THRESHOLDS: Dict[str, float] = {
    "AK-47": 73.1,
    "M4A4": 76.5,
    "M4A1-S": 76.5,
    "AWP": 68.0,
    "SSG 08": 78.2,
    "Desert Eagle": 78.2,
    "USP-S": 81.6,
    "P2000": 81.6,
    "Glock-18": 81.6,
    "P250": 81.6,
    "Five-SeveN": 81.6,
    "Tec-9": 81.6,
    "CZ75-Auto": 81.6,
    "Dual Berettas": 81.6,
    "R8 Revolver": 74.8,
    "Galil AR": 73.1,
    "FAMAS": 74.8,
    "AUG": 74.8,
    "SG 553": 71.4,
    "SCAR-20": 73.1,
    "G3SG1": 73.1,
}

NON_FIREARM_KEYWORDS = (
    "knife",
    "bayonet",
    "c4",
    "hegrenade",
    "flashbang",
    "smokegrenade",
    "molotov",
    "incgrenade",
    "decoy",
    "inferno",
    "taser",
    "zeus",
)

# Friendly Chinese labels for common CS2 callout places
CALLOUT_ZH_MAP: Dict[str, str] = {
    "bombsitea": "A 包点",
    "bombsiteb": "B 包点",
    "middle": "中路 (Mid)",
    "mid": "中路 (Mid)",
    "tspawn": "T 出生点",
    "ctspawn": "CT 出生点",
    "mainhall": "主大厅 (Main)",
    "main": "主干道 (Main)",
    "alley": "通道 (Alley)",
    "outside": "外场 (Outside)",
    "banana": "香蕉道 (Banana)",
    "palace": "A 宫殿 (Palace)",
    "apartments": "公寓/二楼 (Apts)",
    "long": "A 大 (Long)",
    "short": "小道 (Short)",
    "ramp": "斜坡 (Ramp)",
    "lobby": "大厅 (Lobby)",
    "connector": "连接 (Connector)",
    "jungle": "丛林 (Jungle)",
    "stairs": "阶梯 (Stairs)",
    "underpass": "下水道 (Underpass)",
    "tunnel": "暗道 (Tunnel)",
    "upper": "上层 (Upper)",
    "lower": "下层 (Lower)",
    "water": "水下 (Water)",
    "cave": "黑屋/洞穴 (Cave)",
    "donut": "甜甜圈 (Donut)",
    "temple": "神庙 (Temple)",
    "house": "小屋 (House)",
    "market": "超市 (Market)",
    "kitchen": "厨房 (Kitchen)",
    "catwalk": "中路平台 (Catwalk)",
    "pit": "A 坑 (Pit)",
    "arch": "拱门 (Arch)",
    "library": "书房 (Library)",
    "ruins": "废墟 (Ruins)",
    "sidealley": "侧道 (Side Alley)",
}


def _finite(val: float, default: float = 0.0) -> float:
    if val is None or math.isnan(val) or math.isinf(val):
        return default
    return float(val)


def _clamp_score(val: float) -> int:
    return int(max(0, min(100, round(_finite(val, 50.0)))))


def _grade_from_score(score: int) -> str:
    if score >= 92:
        return "S"
    if score >= 86:
        return "A+"
    if score >= 80:
        return "A"
    if score >= 74:
        return "B+"
    if score >= 68:
        return "B"
    if score >= 62:
        return "C+"
    if score >= 55:
        return "C"
    return "D"


def is_firearm_weapon(raw_weapon: str) -> bool:
    if not raw_weapon:
        return False
    low = str(raw_weapon).lower()
    if is_knife_weapon(low) or is_zeus_weapon(low):
        return False
    return not any(k in low for k in NON_FIREARM_KEYWORDS)


def get_precision_threshold(weapon_display: str) -> Optional[float]:
    """Return accurate speed threshold (u/s) for precision weapons, or None for SMGs/shotguns/utility."""
    return PRECISION_WEAPON_THRESHOLDS.get(weapon_display)


def classify_movement_mode(
    speed: float,
    is_walking: bool = False,
    duck_amount: float = 0.0,
    is_airborne: bool = False,
) -> str:
    """Classify a live player tick into air | crouch | walk | idle | run."""
    spd = _finite(speed, 0.0)
    if is_airborne:
        return "air"
    if _finite(duck_amount, 0.0) >= 0.45:
        return "crouch"
    if spd < 15.0:
        return "idle"
    if is_walking or spd <= 138.0 and is_walking:
        return "walk"
    return "run"


def classify_counter_strafe(
    weapon_display: str,
    speed: float,
    crouched: bool = False,
    airborne: bool = False,
) -> Tuple[str, float]:
    """Rate a precision weapon first-shot counter-strafe as perfect | good | bad."""
    threshold = PRECISION_WEAPON_THRESHOLDS.get(weapon_display, 75.0)
    spd = _finite(speed, 0.0)
    if airborne:
        return "bad", threshold
    if crouched and spd <= max(threshold, 85.0):
        return "perfect", threshold
    if spd <= 30.0:
        return "perfect", threshold
    if spd <= threshold:
        return "good", threshold
    return "bad", threshold


def segment_bursts(
    shots: List[Dict[str, Any]],
    tickrate: int = 64,
    gap_sec: float = 0.35,
) -> List[List[Dict[str, Any]]]:
    """Group chronologically ordered firearm shots into bursts (same weapon, gap <= 0.35s)."""
    if not shots:
        return []
    ordered = sorted(shots, key=lambda s: int(s.get("tick", 0)))
    max_gap_ticks = max(1, int(round(gap_sec * tickrate)))
    bursts: List[List[Dict[str, Any]]] = [[ordered[0]]]
    for shot in ordered[1:]:
        prev = bursts[-1][-1]
        dt = int(shot.get("tick", 0)) - int(prev.get("tick", 0))
        same_weapon = str(shot.get("weapon", "")) == str(prev.get("weapon", ""))
        if dt <= max_gap_ticks and same_weapon:
            bursts[-1].append(shot)
        else:
            bursts.append([shot])
    return bursts


def format_callout_name(raw_place: str, x: float = 0.0, y: float = 0.0, bounds: Optional[Dict[str, float]] = None) -> str:
    """Convert raw CS2 place name to concise Chinese label, with quadrant fallback."""
    if raw_place:
        cleaned = raw_place.strip()
        key = "".join(ch for ch in cleaned.lower() if ch.isalnum())
        if key in CALLOUT_ZH_MAP:
            return CALLOUT_ZH_MAP[key]
        # Partial keyword match
        for k, zh in CALLOUT_ZH_MAP.items():
            if k in key and len(k) >= 4:
                return f"{zh} · {cleaned}" if cleaned.lower() not in zh.lower() else zh
        return cleaned

    if bounds:
        cx = (bounds["min_x"] + bounds["max_x"]) / 2.0
        cy = (bounds["min_y"] + bounds["max_y"]) / 2.0
        span_x = max(1.0, bounds["max_x"] - bounds["min_x"])
        span_y = max(1.0, bounds["max_y"] - bounds["min_y"])
        if abs(x - cx) < span_x * 0.18 and abs(y - cy) < span_y * 0.18:
            return "地图中区"
        ns = "北区" if y >= cy else "南区"
        ew = "东侧" if x >= cx else "西侧"
        return f"地图{ns}{ew}"
    return "未知区域"


def compute_routing_metrics(
    path_points: List[Dict[str, Any]],
    tickrate: int = 64,
) -> Dict[str, Any]:
    """Compute distance_m, idle_sec, and backtrack_ratio from sampled round trajectory."""
    if len(path_points) < 2:
        return {"distance_m": 0.0, "idle_sec": 0.0, "backtrack_ratio": 0.0}

    total_dist_units = 0.0
    idle_ticks = 0
    dir_changes = 0
    move_segments = 0
    prev_vec: Optional[Tuple[float, float]] = None

    for i in range(1, len(path_points)):
        p0 = path_points[i - 1]
        p1 = path_points[i]
        dt = max(1, int(p1["tick"]) - int(p0["tick"]))
        dx = float(p1["x"]) - float(p0["x"])
        dy = float(p1["y"]) - float(p0["y"])
        seg = math.hypot(dx, dy)
        # Ignore respawn/teleport jumps (> 500 u/s)
        if seg * tickrate / dt > 500.0:
            continue
        total_dist_units += seg
        if p1.get("mode") == "idle" or float(p1.get("speed", 0.0)) < 15.0:
            idle_ticks += dt
        if seg >= 25.0:
            ux, uy = dx / seg, dy / seg
            move_segments += 1
            if prev_vec is not None:
                dot = prev_vec[0] * ux + prev_vec[1] * uy
                if dot < -0.35:  # sharp >110 deg reversal -> backtracking / hesitation
                    dir_changes += 1
            prev_vec = (ux, uy)

    distance_m = round(total_dist_units * UNITS_TO_METERS, 1)
    idle_sec = round(idle_ticks / float(tickrate), 1)
    backtrack_ratio = round(dir_changes / float(max(1, move_segments)), 3)
    return {
        "distance_m": distance_m,
        "idle_sec": idle_sec,
        "backtrack_ratio": backtrack_ratio,
    }


def _compute_bounds_from_points(
    coords: List[Tuple[float, float]],
    map_name: str,
) -> Dict[str, float]:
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


def generate_coaching_feedback(
    scores: Dict[str, int],
    stats: Dict[str, Any],
    round_reviews: List[Dict[str, Any]],
) -> Tuple[List[str], List[str], List[Dict[str, Any]]]:
    """Generate data-backed strengths, weaknesses, and prioritized coaching suggestions."""
    strengths: List[str] = []
    weaknesses: List[str] = []
    suggestions: List[Dict[str, Any]] = []

    rounds_played = max(1, int(stats.get("rounds_played", 1)))
    cs_good = float(stats.get("counter_strafe_good_pct", 0.0))
    cs_perf = float(stats.get("counter_strafe_perfect_pct", 0.0))
    avg_spd = float(stats.get("avg_first_shot_speed", 0.0))
    moving_cnt = int(stats.get("moving_fire_count", 0))
    precision_cnt = int(stats.get("precision_first_shots", 0))
    avg_settle = float(stats.get("avg_settle_ms", 0.0))
    hit_rate = float(stats.get("hit_rate_pct", 0.0))
    hs_rate = float(stats.get("hs_rate_pct", 0.0))
    early_deaths = int(stats.get("early_deaths", 0))
    untraded_deaths = int(stats.get("untraded_deaths", 0))
    walk_pct = float(stats.get("walk_pct", 0.0))
    run_pct = float(stats.get("run_pct", 0.0))
    crouch_pct = float(stats.get("crouch_pct", 0.0))
    air_pct = float(stats.get("air_pct", 0.0))
    flashed_shots = int(stats.get("flashed_shots", 0))
    survival_rate = float(stats.get("survival_rate", 0.0))
    crouch_spray_pct = float(stats.get("crouch_spray_pct", 0.0))

    # Collect problem round numbers per issue category
    bad_strafe_rounds = [
        r["round_num"] for r in round_reviews
        if r["counter_strafe"]["bad_count"] >= 2 or (
            r["counter_strafe"]["precision_first_shots"] >= 2 and r["counter_strafe"]["good_pct"] < 65.0
        )
    ]
    early_death_rounds = [r["round_num"] for r in round_reviews if r["positioning"]["early_death"]]
    untraded_rounds = [r["round_num"] for r in round_reviews if r["positioning"]["untraded_death"]]
    high_backtrack_rounds = [
        r["round_num"] for r in round_reviews
        if r["routing"]["backtrack_ratio"] >= 0.28 or r["routing"]["idle_sec"] >= 35.0
    ]
    low_walk_rounds = [
        r["round_num"] for r in round_reviews
        if r["movement"]["run_pct"] >= 72.0 and r["movement"]["walk_pct"] < 10.0 and not r["survived"]
    ]
    crouch_heavy_rounds = [
        r["round_num"] for r in round_reviews
        if r["counter_strafe"]["precision_first_shots"] >= 2
        and r["counter_strafe"]["crouch_shot_count"] / max(1, r["counter_strafe"]["precision_first_shots"]) >= 0.6
    ]
    flashed_rounds = [r["round_num"] for r in round_reviews if r["shooting"]["flashed_shots"] >= 2]
    low_acc_rounds = [
        r["round_num"] for r in round_reviews
        if r["shooting"]["shots"] >= 15 and r["shooting"]["hit_rate_pct"] < 15.0
    ]

    # --- Strengths ---
    if precision_cnt >= 5 and cs_good >= 78.0:
        strengths.append(
            f"急停基本功扎实：精准武器首枪急停合格率达 {cs_good:.1f}%（完美急停 {cs_perf:.1f}%），平均首枪移速仅 {avg_spd:.1f} u/s。"
        )
    if hs_rate >= 48.0:
        strengths.append(f"爆头准星预瞄优秀：整场击杀爆头率达 {hs_rate:.1f}%，中近距离首枪压制力强。")
    if hit_rate >= 24.0:
        strengths.append(f"开枪命中效率高：整体开火命中率 {hit_rate:.1f}%，弹道控制稳定。")
    if early_deaths <= max(1, rounds_played // 8) and untraded_deaths <= max(2, rounds_played // 5):
        strengths.append(
            f"站位协同意识良好：全场仅 {early_deaths} 次开局早亡、{untraded_deaths} 次无补枪阵亡，团队换人效率高。"
        )
    if scores["routing"] >= 80:
        strengths.append(f"转点与路线执行果断：走位评分 {scores['routing']} 分，全图跑动决策清晰、较少犹豫回撤。")
    if scores["movement"] >= 80 and 12.0 <= walk_pct <= 45.0:
        strengths.append(f"静步与提速节奏均衡：静步占比 {walk_pct:.1f}%、奔跑占比 {run_pct:.1f}%，信息隐蔽与提速切换自然。")
    if not strengths:
        best_dim = max(scores.items(), key=lambda kv: kv[1])
        dim_names = {
            "positioning": "选位站位",
            "routing": "走位路线",
            "movement": "移动方式",
            "shooting": "开枪质量",
            "counter_strafe": "急停控制",
        }
        strengths.append(f"本场相对最稳定的环节是【{dim_names.get(best_dim[0], best_dim[0])}】（{best_dim[1]} 分），可作为后续稳健发挥的锚点。")

    # --- Weaknesses & Actionable Suggestions ---

    # 1. Counter-strafe issues
    if precision_cnt >= 4 and (cs_good < 75.0 or moving_cnt >= 5):
        prio = "high" if cs_good < 62.0 or moving_cnt >= 10 else "medium"
        weaknesses.append(
            f"急停不够充分：精准武器 {precision_cnt} 次首枪中有 {moving_cnt} 次在移动超速状态下开火（合格率 {cs_good:.1f}%，均速 {avg_spd:.1f} u/s）。"
        )
        suggestions.append(
            {
                "id": "sug_counter_strafe",
                "dimension": "counter_strafe",
                "priority": prio,
                "title": "强化急停同步，杜绝“边跑边开第一枪”",
                "evidence": f"本场精准武器首枪共 {precision_cnt} 次，移动开枪失误 {moving_cnt} 次，急停合格率 {cs_good:.1f}%，平均首枪移速 {avg_spd:.1f} u/s"
                + (f"，平均急停耗时 {avg_settle:.0f} ms。" if avg_settle > 0 else "。"),
                "advice": "横向拉枪看到敌人时，务必先松开当前方向键并轻点反方向键（A↔D）约 70~100ms，待速度降至 75 u/s 以下再点射第一发；切忌在未减速完成时提前左键。",
                "drill": "创意工坊 Aim Botz / Fast Aim Reflex 开启 `cl_showpos 1`（观察 vel < 75 再开火），每天 150 次左右急停单点 + 100 次 2-3 发短点。",
                "rounds": bad_strafe_rounds[:6],
            }
        )

    # 2. Untraded / isolated early deaths (Positioning)
    if untraded_deaths >= 3 or early_deaths >= 3:
        prio = "high" if (untraded_deaths >= max(4, rounds_played // 3) or early_deaths >= 4) else "medium"
        weaknesses.append(
            f"站位偏孤立且易被白给：出现 {early_deaths} 次 25 秒内早亡与 {untraded_deaths} 次无人补枪的阵亡。"
        )
        suggestions.append(
            {
                "id": "sug_positioning_trade",
                "dimension": "positioning",
                "priority": prio,
                "title": "减少孤立干拉，保持与队友 8~12m 补枪间距",
                "evidence": f"全场 {rounds_played} 回合中发生 {early_deaths} 次开局 25s 内无击杀早亡、{untraded_deaths} 次阵亡后 4 秒内队友无法补枪。",
                "advice": "进攻前压前先确认小地图队友是否在可补枪位置，无道具配合时不要单人干拉多架位点位；防守方首杀后第一时间利用掩体退防换位，避免二次对枪白给。",
                "drill": "复盘下方关联回合的 2D 路线图，检查阵亡时最近队友距离；下一场强制养成“拉枪前看一眼小地图队友位置”的习惯。",
                "rounds": sorted(set(early_death_rounds + untraded_rounds))[:6],
            }
        )

    # 3. Movement mode (too much running / sound leaks OR excessive crouching)
    if run_pct >= 68.0 and walk_pct < 12.0:
        weaknesses.append(f"脚步暴露偏多：奔跑占比高达 {run_pct:.1f}%，静步占比仅 {walk_pct:.1f}%，容易提前暴露站位与转点意图。")
        suggestions.append(
            {
                "id": "sug_movement_walk",
                "dimension": "movement",
                "priority": "medium",
                "title": "增加关键区域静步控图，减少无谓脚步泄露",
                "evidence": f"整场存活期间奔跑占比 {run_pct:.1f}%，静步占比仅 {walk_pct:.1f}%，在多回合未存活且缺乏静音接近。",
                "advice": "在进入交火前 15 米的静音触发区、残局摸点及绕后阶段，主动按住 Shift 静步收集声音信息；只有在确认暴露或需要快速同步补枪时才提速奔跑。",
                "drill": "在回防/残局回合有意识控制“听到第一个信息后再提速”，将静步占比提升至 15%~30% 的健康区间。",
                "rounds": low_walk_rounds[:6],
            }
        )
    elif crouch_pct >= 24.0 or crouch_spray_pct >= 45.0:
        weaknesses.append(
            f"习惯性蹲射偏多：蹲伏移动占比 {crouch_pct:.1f}%，首枪即蹲比例达 {crouch_spray_pct:.1f}%，容易锁死机动性被爆头反杀。"
        )
        suggestions.append(
            {
                "id": "sug_movement_crouch",
                "dimension": "movement",
                "priority": "medium",
                "title": "改掉见人秒蹲习惯，优先站立急停二次拉扯",
                "evidence": f"本场蹲伏时间占比 {crouch_pct:.1f}%，精准武器首枪蹲射占比 {crouch_spray_pct:.1f}%。",
                "advice": "中远距离对枪时先用 A/D 站立急停点射 2~3 发再横向微移重置后坐力，仅在确定要泼水扫射压枪的第 4 发之后再配合蹲伏修正弹道。",
                "drill": "死斗模式临时解绑 Ctrl（蹲键）打 15 分钟纯站立急停对枪，破除“左键+蹲”的肌肉记忆。",
                "rounds": crouch_heavy_rounds[:6],
            }
        )

    if air_pct >= 9.0:
        suggestions.append(
            {
                "id": "sug_movement_air",
                "dimension": "movement",
                "priority": "low",
                "title": "减少交火区无意义跳跃，避免空中失准与落地僵直",
                "evidence": f"本场跳跃/空中状态占比达 {air_pct:.1f}%，偏高于常规竞技节奏（通常 2%~6%）。",
                "advice": "除信息跳看（Jump Spot）或特定身法跳箱外，过点与对枪前保持双脚着地，避免被敌人抓空中 Timing 无法还手。",
                "drill": "常规架枪与转点过门时以“急停+横向走位”替代习惯性空格跳跃，仅在确认无敌人架线时做身法跳。",
                "rounds": [r["round_num"] for r in round_reviews if r["movement"]["air_pct"] >= 10.0][:6],
            }
        )

    # 4. Shooting quality (low hit rate, low HS%, flashed shots, over-spraying)
    if hit_rate < 18.0 and int(stats.get("total_shots", 0)) >= 30:
        prio = "high" if hit_rate < 13.0 else "medium"
        weaknesses.append(f"开枪命中率偏低：全场命中率 {hit_rate:.1f}%，平均每击杀消耗 {stats.get('avg_shots_per_kill', 0):.1f} 发子弹。")
        suggestions.append(
            {
                "id": "sug_shooting_accuracy",
                "dimension": "shooting",
                "priority": prio,
                "title": "优化预瞄高度与前 5 发控枪，减少无效扫射",
                "evidence": f"全场开火 {stats.get('total_shots', 0)} 发，命中率 {hit_rate:.1f}%，爆头率 {hs_rate:.1f}%，平均每次击杀耗弹 {stats.get('avg_shots_per_kill', 0):.1f} 发。",
                "advice": "移动过程中始终将准星预放在常见掩体爆头线高度，中远距离改用 2~4 发短点射替代长时间扫射；失准超过 6 发立即横向拉扯重置后坐力。",
                "drill": "创意工坊 Recoil Master 练习 AK-47/M4 前 10 发压枪 10 分钟 + Yprac/Refrag 预瞄跑图 10 分钟。",
                "rounds": low_acc_rounds[:6],
            }
        )
    elif hs_rate < 32.0 and int(stats.get("total_shots", 0)) >= 20:
        weaknesses.append(f"准星预瞄偏低：击杀爆头率仅 {hs_rate:.1f}%，对枪容易陷入拼身位伤害。")
        suggestions.append(
            {
                "id": "sug_shooting_hs",
                "dimension": "shooting",
                "priority": "medium",
                "title": "抬高常规预瞄线，提升首枪爆头终结率",
                "evidence": f"本场击杀爆头率 {hs_rate:.1f}%（健康目标 ≥40%），多回合需要靠扫射身体完成击杀。",
                "advice": "搜点与架枪时以地图箱沿、门框中上沿作为爆头线参考，给敌人拉出方向留出约半个身位的反应提前量。",
                "drill": "社区 HS-Only 爆头死斗练习 15 分钟，专注首枪定位而非压枪补伤害。",
                "rounds": [r["round_num"] for r in round_reviews if r["shooting"]["shots"] >= 8 and r["shooting"]["hs_kills"] == 0][:6],
            }
        )

    if flashed_shots >= 4:
        suggestions.append(
            {
                "id": "sug_shooting_flash",
                "dimension": "shooting",
                "priority": "low",
                "title": "吃闪后优先寻找掩体退防，减少全白盲扫",
                "evidence": f"本场共有 {flashed_shots} 发子弹在致盲状态下射出，容易暴露位置且浪费弹匣。",
                "advice": "听到闪光弹落地音或屏幕变白瞬间优先凭记忆退回掩体后方，仅在贴脸被迫拼命时预判扫射。",
                "drill": "每回合架枪前先明确身后最近的退防掩体方向，听到高闪提示音第一时间背闪或后撤，而非原地按住左键。",
                "rounds": flashed_rounds[:6],
            }
        )

    # 5. Routing / hesitation
    if high_backtrack_rounds:
        suggestions.append(
            {
                "id": "sug_routing_decisive",
                "dimension": "routing",
                "priority": "medium" if len(high_backtrack_rounds) >= 3 else "low",
                "title": "减少回合中段反复折返与长时间原地滞留",
                "evidence": f"在 {len(high_backtrack_rounds)} 个回合中出现明显折返走位或超过 35 秒的长时间滞留，影响转点与补防节奏。",
                "advice": "开局前明确本回合默认控图任务与转点触发条件（如队友掉人或包点现身），一旦确定回防或转点立即沿最短安全路线切刀/静步推进。",
                "drill": "逐一查看关联回合的 2D 行走路线图，标注出犹豫来回走动的时间点并复盘当时应该做出的转点决定。",
                "rounds": high_backtrack_rounds[:6],
            }
        )

    # Ensure at least 2 useful suggestions even for strong games
    if len(suggestions) < 2:
        suggestions.append(
            {
                "id": "sug_elite_polish",
                "dimension": "counter_strafe",
                "priority": "low",
                "title": "进一步压缩急停耗时，冲击职业级首枪响应",
                "evidence": f"本场整体发挥稳健（存活率 {survival_rate:.1f}%，急停合格率 {cs_good:.1f}%），已具备高分段基础。",
                "advice": "可重点针对残局与首杀对枪的细节：缩短急停响应至 120ms 以内，并在取得首杀后立刻利用地形二次拉扯打时间差。",
                "drill": "高强度社区 DM 每次热身 10 分钟专注“移动→急停→2发爆头→立即横移”的连贯循环。",
                "rounds": [r["round_num"] for r in round_reviews if r["round_score"] < 75][:5],
            }
        )

    if not weaknesses:
        weaknesses.append("本场未发现明显硬伤，可重点围绕高压残局决策与首杀转化率做进阶打磨。")

    # Sort suggestions by priority: high -> medium -> low
    prio_rank = {"high": 0, "medium": 1, "low": 2}
    suggestions.sort(key=lambda s: prio_rank.get(s.get("priority", "low"), 2))

    return strengths[:3], weaknesses[:4], suggestions[:6]


def analyze_match_review(
    demo_path: str,
    demo_record: Dict[str, Any],
    parsed_detail: Dict[str, Any],
    steamid: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Perform deep per-round and match-wide coaching review for one player on a CS2 demo.
    Designed to finish in ~1-3s on full 200MB demos via a single batched parse_ticks call.
    """
    playable_path, _header_peek = resolve_and_validate_demo(demo_path)

    demo_id = int(demo_record.get("id", 0))
    demo_filename = str(demo_record.get("filename") or os.path.basename(demo_path))
    map_name = str(demo_record.get("map_name") or "")
    tickrate = int(demo_record.get("tickrate") or 64) or 64

    players_meta: List[Dict[str, Any]] = parsed_detail.get("players") or []
    rounds_meta: List[Dict[str, Any]] = parsed_detail.get("rounds") or []

    # Build clean player selector list
    selector_players: List[Dict[str, Any]] = [
        {
            "steamid": str(p.get("steamid") or ""),
            "name": str(p.get("name") or p.get("steamid") or "Unknown"),
            "team": str(p.get("team") or ""),
            "kills": int(p.get("kills", 0)),
            "deaths": int(p.get("deaths", 0)),
        }
        for p in players_meta
        if p.get("steamid") or p.get("name")
    ]

    # Select target player: explicit steamid -> match demo client_name -> highest-kill player
    selected: Optional[Dict[str, Any]] = None
    if steamid:
        want = str(steamid).strip()
        for p in selector_players:
            if p["steamid"] == want or p["name"].lower() == want.lower():
                selected = p
                break
    if selected is None and demo_record.get("client_name"):
        cname = str(demo_record["client_name"]).strip().lower()
        for p in selector_players:
            if p["name"].lower() == cname:
                selected = p
                break
    if selected is None and selector_players:
        selected = max(selector_players, key=lambda p: (p["kills"], -p["deaths"]))
    if selected is None:
        raise DemoParseError("该 Demo 中未解析到有效玩家数据，无法生成复盘分析")

    target_sid = selected["steamid"]
    target_name = selected["name"]

    try:
        parser = DemoParser(playable_path)
    except Exception as exc:
        raise DemoParseError(f"无法打开 Demo 进行复盘分析：{exc}") from exc

    # Parse needed events once
    weapon_fires_raw = _parse_event_safe(parser, "weapon_fire")
    deaths_raw = _parse_event_safe(parser, "player_death", player_props=["team_num", "team_name"])
    hurts_raw = _parse_event_safe(parser, "player_hurt", player_props=["team_num"])

    # Normalize rounds
    if not rounds_meta:
        max_t = max([_safe_int(d.get("tick"), 0) for d in deaths_raw] + [1280])
        rounds_meta = [
            {
                "round_num": 1,
                "start_tick": 0,
                "freeze_end_tick": 0,
                "end_tick": max_t,
                "winner": "",
            }
        ]
    sorted_rounds = sorted(rounds_meta, key=lambda r: int(r.get("round_num", 0)))

    def _find_round_num(tick: int) -> Optional[int]:
        for r in sorted_rounds:
            st = int(r.get("start_tick", 0))
            et = int(r.get("end_tick", 0))
            if st <= tick <= et + int(tickrate * 4):
                return int(r["round_num"])
        return None

    def _is_target(sid_val: Any, name_val: Any) -> bool:
        s = str(sid_val or "").strip()
        n = str(name_val or "").strip()
        if target_sid and s:
            return s == target_sid
        return bool(target_name and n == target_name)

    # Index events per round
    deaths_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    target_death_by_round: Dict[int, Dict[str, Any]] = {}
    target_kills_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    target_hurts_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    target_hurt_taken_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    target_shots_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)

    for d in deaths_raw:
        tk = _safe_int(d.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is None:
            continue
        rec = {
            "tick": tk,
            "attacker": str(d.get("attacker_name") or ""),
            "attacker_steamid": str(d.get("attacker_steamid") or ""),
            "victim": str(d.get("user_name") or ""),
            "victim_steamid": str(d.get("user_steamid") or ""),
            "weapon": normalize_weapon(d.get("weapon")),
            "headshot": _safe_bool(d.get("headshot")),
            "attacker_team": normalize_team(d.get("attacker_team_num") if d.get("attacker_team_num") is not None else d.get("attacker_team_name")),
            "victim_team": normalize_team(d.get("user_team_num") if d.get("user_team_num") is not None else d.get("user_team_name")),
        }
        deaths_by_round[rnum].append(rec)
        if _is_target(rec["victim_steamid"], rec["victim"]):
            if rnum not in target_death_by_round:
                target_death_by_round[rnum] = rec
        elif _is_target(rec["attacker_steamid"], rec["attacker"]):
            if not (rec["attacker_team"] and rec["victim_team"] and rec["attacker_team"] == rec["victim_team"]):
                target_kills_by_round[rnum].append(rec)

    for h in hurts_raw:
        tk = _safe_int(h.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is None:
            continue
        a_sid = str(h.get("attacker_steamid") or "")
        a_name = str(h.get("attacker_name") or "")
        v_sid = str(h.get("user_steamid") or "")
        v_name = str(h.get("user_name") or "")
        a_team = normalize_team(h.get("attacker_team_num"))
        v_team = normalize_team(h.get("user_team_num"))
        dmg = min(100, max(0, _safe_int(h.get("dmg_health"), 0)))
        if _is_target(a_sid, a_name) and not _is_target(v_sid, v_name):
            if not (a_team and v_team and a_team == v_team):
                target_hurts_by_round[rnum].append(
                    {"tick": tk, "dmg": dmg, "weapon": normalize_weapon(h.get("weapon")), "victim": v_name}
                )
        elif _is_target(v_sid, v_name) and not _is_target(a_sid, a_name):
            target_hurt_taken_by_round[rnum].append({"tick": tk, "dmg": dmg})

    for wf in weapon_fires_raw:
        if not _is_target(wf.get("user_steamid"), wf.get("user_name")):
            continue
        raw_w = str(wf.get("weapon") or "")
        if not is_firearm_weapon(raw_w):
            continue
        tk = _safe_int(wf.get("tick"), 0)
        rnum = _find_round_num(tk)
        if rnum is None:
            continue
        target_shots_by_round[rnum].append(
            {
                "tick": tk,
                "weapon": normalize_weapon(raw_w),
                "raw_weapon": raw_w,
            }
        )

    # Pre-segment bursts per round so we know exact first-shot ticks to sample densely!
    bursts_by_round: Dict[int, List[List[Dict[str, Any]]]] = {}
    precision_first_shots_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)

    wanted_ticks: Set[int] = set()
    path_ticks_by_round: Dict[int, List[int]] = {}
    sample_step = 16  # 0.25s intervals for smooth routing & movement mode breakdown

    for r in sorted_rounds:
        rnum = int(r["round_num"])
        start_t = int(r.get("start_tick", 0))
        freeze_t = int(r.get("freeze_end_tick") or start_t)
        end_t = int(r.get("end_tick") or freeze_t + tickrate)
        death_ev = target_death_by_round.get(rnum)
        death_t = int(death_ev["tick"]) if death_ev else None
        alive_end = min(end_t, death_t) if death_t is not None else end_t
        if alive_end < freeze_t:
            alive_end = max(freeze_t, start_t)

        r_path_ticks = list(range(freeze_t, alive_end + 1, sample_step))
        if not r_path_ticks or r_path_ticks[-1] != alive_end:
            r_path_ticks.append(alive_end)
        path_ticks_by_round[rnum] = r_path_ticks
        wanted_ticks.update(r_path_ticks)

        # Add death tick and kill ticks for exact pin & teammate proximity
        if death_t is not None:
            wanted_ticks.add(death_t)
        for k in target_kills_by_round.get(rnum, []):
            wanted_ticks.add(k["tick"])

        # Segment shots in this round
        r_shots = sorted(target_shots_by_round.get(rnum, []), key=lambda s: s["tick"])
        r_bursts = segment_bursts(r_shots, tickrate=tickrate, gap_sec=0.35)
        bursts_by_round[rnum] = r_bursts

        for s in r_shots:
            wanted_ticks.add(s["tick"])
        for b in r_bursts:
            first_shot = b[0]
            if get_precision_threshold(first_shot["weapon"]) is not None:
                precision_first_shots_by_round[rnum].append(first_shot)
                st = first_shot["tick"]
                # Sample [st - 24 .. st] step 2 for instantaneous ΔX/Δt speed & settle_ms!
                for dt in range(0, 26, 2):
                    if st - dt >= 0:
                        wanted_ticks.add(st - dt)

    sorted_wanted_ticks = sorted(wanted_ticks)

    # Single batched parse_ticks call for the entire match!
    tick_props_candidates = [
        ["X", "Y", "yaw", "is_walking", "duck_amount", "is_airborne", "is_alive", "health", "team_num", "flash_duration", "last_place_name"],
        ["X", "Y", "yaw", "is_walking", "duck_amount", "is_airborne", "is_alive", "health", "team_num", "flash_duration"],
        ["X", "Y", "yaw", "is_alive", "health", "team_num"],
    ]
    tick_rows: List[Dict[str, Any]] = []
    if sorted_wanted_ticks:
        for props in tick_props_candidates:
            try:
                df = parser.parse_ticks(props, ticks=sorted_wanted_ticks)
                tick_rows = _df_to_records(df)
                break
            except Exception:
                continue

    # Index tick snapshots: target_snap[tick] and all_snaps_by_tick[tick]
    target_snap: Dict[int, Dict[str, Any]] = {}
    all_snaps_by_tick: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    all_match_coords: List[Tuple[float, float]] = []

    for row in tick_rows:
        tk = _safe_int(row.get("tick"), -1)
        if tk < 0:
            continue
        x_val = row.get("X")
        y_val = row.get("Y")
        if x_val is None or y_val is None:
            continue
        xf = _safe_float(x_val, 0.0)
        yf = _safe_float(y_val, 0.0)
        hp = _safe_int(row.get("health"), 0)
        alive = _safe_bool(row.get("is_alive")) if row.get("is_alive") is not None else hp > 0
        team = normalize_team(row.get("team_num"))
        snap = {
            "tick": tk,
            "steamid": str(row.get("steamid") or ""),
            "name": str(row.get("name") or ""),
            "team": team,
            "x": xf,
            "y": yf,
            "yaw": _safe_float(row.get("yaw"), 0.0),
            "alive": alive,
            "hp": hp,
            "is_walking": _safe_bool(row.get("is_walking")),
            "duck_amount": _safe_float(row.get("duck_amount"), 0.0),
            "is_airborne": _safe_bool(row.get("is_airborne")),
            "flash_duration": _safe_float(row.get("flash_duration"), 0.0),
            "last_place_name": str(row.get("last_place_name") or ""),
        }
        if alive and (xf != 0.0 or yf != 0.0):
            all_match_coords.append((xf, yf))
        all_snaps_by_tick[tk].append(snap)
        if _is_target(snap["steamid"], snap["name"]):
            target_snap[tk] = snap

    match_bounds = _compute_bounds_from_points(all_match_coords, map_name)

    def _instant_speed_at(tk: int) -> float:
        """Compute instantaneous horizontal speed (u/s) at tick tk from ΔX/Δt."""
        s1 = target_snap.get(tk)
        if not s1:
            return 0.0
        for delta in (2, 4, 1, 6, 8, 16):
            s0 = target_snap.get(tk - delta)
            if s0 is not None:
                dist = math.hypot(s1["x"] - s0["x"], s1["y"] - s0["y"])
                spd = dist * float(tickrate) / float(delta)
                return round(min(450.0, spd), 1) if spd <= 480.0 else 0.0
        return 0.0

    def _estimate_settle_ms(shot_tick: int, threshold: float) -> Optional[float]:
        """Estimate time (ms) from recent >120 u/s movement peak down to <= threshold before shot_tick."""
        window_ticks = [shot_tick - dt for dt in range(24, -1, -2) if (shot_tick - dt) in target_snap]
        if len(window_ticks) < 3:
            return None
        speeds: List[Tuple[int, float]] = []
        for i in range(1, len(window_ticks)):
            t0, t1 = window_ticks[i - 1], window_ticks[i]
            dt = max(1, t1 - t0)
            p0, p1 = target_snap[t0], target_snap[t1]
            spd = math.hypot(p1["x"] - p0["x"], p1["y"] - p0["y"]) * float(tickrate) / float(dt)
            if spd > 480.0:
                spd = 0.0
            speeds.append((t1, spd))

        # Find most recent fast tick (>120 u/s) before shot_tick
        peak_idx: Optional[int] = None
        for idx in range(len(speeds) - 1, -1, -1):
            if speeds[idx][1] > 120.0:
                peak_idx = idx
                break
        if peak_idx is None:
            return None  # Player was already stationary / walking slowly before firing

        # Find first tick after peak_idx where speed settled <= threshold
        for idx in range(peak_idx + 1, len(speeds)):
            if speeds[idx][1] <= threshold:
                settle_ticks = speeds[idx][0] - speeds[peak_idx][0]
                return round(settle_ticks * 1000.0 / float(tickrate), 1)
        return None

    def _nearest_teammate_dist_m(tk: int, side: str) -> Optional[float]:
        me = target_snap.get(tk)
        if not me or not side:
            return None
        best: Optional[float] = None
        for other in all_snaps_by_tick.get(tk, []):
            if other["team"] != side or not other["alive"]:
                continue
            if _is_target(other["steamid"], other["name"]):
                continue
            d_m = math.hypot(me["x"] - other["x"], me["y"] - other["y"]) * UNITS_TO_METERS
            if best is None or d_m < best:
                best = d_m
        return round(best, 1) if best is not None else None

    # ------------------------------------------------------------------
    # Per-round 5-dimension evaluation
    # ------------------------------------------------------------------
    round_reviews: List[Dict[str, Any]] = []

    # Match-wide accumulators
    total_survived = 0
    total_opening_duels = 0
    total_opening_wins = 0
    total_early_deaths = 0
    total_untraded_deaths = 0
    total_distance_m = 0.0
    total_mode_counts: Counter[str] = Counter()
    total_shots = 0
    total_hits = 0
    total_kills = 0
    total_hs_kills = 0
    total_flashed_shots = 0
    total_precision_first_shots = 0
    total_cs_perfect = 0
    total_cs_good = 0
    total_cs_bad = 0
    total_cs_crouch = 0
    all_first_shot_speeds: List[float] = []
    all_settle_ms: List[float] = []

    dim_score_lists: Dict[str, List[int]] = {
        "positioning": [],
        "routing": [],
        "movement": [],
        "shooting": [],
        "counter_strafe": [],
    }

    for r in sorted_rounds:
        rnum = int(r["round_num"])
        start_t = int(r.get("start_tick", 0))
        freeze_t = int(r.get("freeze_end_tick") or start_t)
        end_t = int(r.get("end_tick") or freeze_t + tickrate)
        winner = normalize_team(r.get("winner"))

        r_deaths = sorted(deaths_by_round.get(rnum, []), key=lambda x: x["tick"])
        death_ev = target_death_by_round.get(rnum)
        death_t = int(death_ev["tick"]) if death_ev else None
        survived = death_ev is None
        if survived:
            total_survived += 1

        r_kills = target_kills_by_round.get(rnum, [])
        r_hurts = target_hurts_by_round.get(rnum, [])
        r_hurt_taken = target_hurt_taken_by_round.get(rnum, [])
        r_shots = sorted(target_shots_by_round.get(rnum, []), key=lambda s: s["tick"])
        r_bursts = bursts_by_round.get(rnum, [])
        r_prec_firsts = precision_first_shots_by_round.get(rnum, [])

        # Determine player's side in this round
        r_path_ticks = path_ticks_by_round.get(rnum, [])
        side = ""
        for pt in r_path_ticks:
            sn = target_snap.get(pt)
            if sn and sn["team"]:
                side = sn["team"]
                break
        if not side and death_ev:
            side = death_ev.get("victim_team") or ""
        if not side and r_kills:
            side = r_kills[0].get("attacker_team") or ""
        if not side:
            side = selected.get("team") or ""

        alive_end_t = min(end_t, death_t) if death_t is not None else end_t
        alive_sec = round(max(0.0, (alive_end_t - freeze_t) / float(tickrate)), 1)
        r_damage = sum(h["dmg"] for h in r_hurts)
        r_kill_count = len(r_kills)
        r_hs_count = sum(1 for k in r_kills if k["headshot"])

        # --- 1. Build Routing Path & Movement Modes ---
        path_points: List[Dict[str, Any]] = []
        mode_counts: Counter[str] = Counter()
        place_counts: Counter[str] = Counter()
        speeds_list: List[float] = []

        prev_pt: Optional[Dict[str, Any]] = None
        for pt_tick in r_path_ticks:
            sn = target_snap.get(pt_tick)
            if sn is None:
                continue
            if not sn["alive"] and death_t is not None and pt_tick > death_t:
                break
            if prev_pt is not None:
                dt = max(1, pt_tick - int(prev_pt["tick"]))
                dist = math.hypot(sn["x"] - float(prev_pt["x"]), sn["y"] - float(prev_pt["y"]))
                spd = dist * float(tickrate) / float(dt)
                spd = round(min(450.0, spd), 1) if spd <= 480.0 else 0.0
            else:
                spd = 0.0

            mode = classify_movement_mode(
                speed=spd,
                is_walking=sn["is_walking"],
                duck_amount=sn["duck_amount"],
                is_airborne=sn["is_airborne"],
            )
            mode_counts[mode] += 1
            total_mode_counts[mode] += 1
            speeds_list.append(spd)
            if sn["last_place_name"]:
                place_counts[sn["last_place_name"]] += 1

            pt_obj = {
                "tick": pt_tick,
                "x": round(sn["x"], 1),
                "y": round(sn["y"], 1),
                "yaw": round(sn["yaw"], 1),
                "speed": spd,
                "mode": mode,
            }
            path_points.append(pt_obj)
            prev_pt = pt_obj

        mode_total = max(1, sum(mode_counts.values()))
        walk_pct = round(mode_counts["walk"] * 100.0 / mode_total, 1)
        run_pct = round(mode_counts["run"] * 100.0 / mode_total, 1)
        crouch_pct = round(mode_counts["crouch"] * 100.0 / mode_total, 1)
        air_pct = round(mode_counts["air"] * 100.0 / mode_total, 1)
        idle_pct = round(mode_counts["idle"] * 100.0 / mode_total, 1)
        avg_speed = round(sum(speeds_list) / float(len(speeds_list)), 1) if speeds_list else 0.0
        max_speed = round(max(speeds_list), 1) if speeds_list else 0.0

        route_metrics = compute_routing_metrics(path_points, tickrate=tickrate)
        total_distance_m += route_metrics["distance_m"]

        # Primary zone callout
        if place_counts:
            raw_top_place = place_counts.most_common(1)[0][0]
            primary_zone = format_callout_name(raw_top_place)
        elif path_points:
            mid_pt = path_points[len(path_points) // 2]
            primary_zone = format_callout_name("", mid_pt["x"], mid_pt["y"], match_bounds)
        else:
            primary_zone = "出生点"

        # --- 2. Positioning & First-Contact / Trade Analysis ---
        contact_ticks: List[int] = []
        if r_kills:
            contact_ticks.append(r_kills[0]["tick"])
        if r_hurts:
            contact_ticks.append(r_hurts[0]["tick"])
        if r_hurt_taken:
            contact_ticks.append(r_hurt_taken[0]["tick"])
        if death_t is not None:
            contact_ticks.append(death_t)

        first_contact_tick = min(contact_ticks) if contact_ticks else None
        first_contact_sec = (
            round(max(0.0, (first_contact_tick - freeze_t) / float(tickrate)), 1)
            if first_contact_tick is not None
            else None
        )

        # Opening duel check (first death of the entire round involves our player)
        if r_deaths:
            first_d = r_deaths[0]
            if _is_target(first_d["attacker_steamid"], first_d["attacker"]):
                total_opening_duels += 1
                total_opening_wins += 1
            elif _is_target(first_d["victim_steamid"], first_d["victim"]):
                total_opening_duels += 1

        early_death = bool(
            death_t is not None
            and (death_t - freeze_t) < int(25.0 * tickrate)
            and r_kill_count == 0
        )
        if early_death:
            total_early_deaths += 1

        untraded_death = False
        if death_ev is not None and death_t is not None:
            killer_sid = death_ev.get("attacker_steamid") or ""
            killer_name = death_ev.get("attacker") or ""
            traded = False
            for d in r_deaths:
                if death_t < d["tick"] <= death_t + int(4.0 * tickrate):
                    same_killer = (killer_sid and d["victim_steamid"] == killer_sid) or (
                        killer_name and d["victim"] == killer_name
                    )
                    if same_killer and (not side or d["attacker_team"] == side):
                        traded = True
                        break
            untraded_death = not traded
            if untraded_death:
                total_untraded_deaths += 1

        ref_tick = death_t if death_t is not None else (first_contact_tick or (r_path_ticks[-1] if r_path_ticks else freeze_t))
        nearest_tm_m = _nearest_teammate_dist_m(ref_tick, side)

        # Exposure classification
        if early_death and (nearest_tm_m is None or nearest_tm_m > 16.0):
            exposure_label = "孤立前压"
        elif untraded_death and (nearest_tm_m is None or nearest_tm_m > 14.0):
            exposure_label = "孤立站位"
        elif death_t is None and r_kill_count >= 2 and (nearest_tm_m is None or nearest_tm_m > 18.0):
            exposure_label = "残局处理"
        elif nearest_tm_m is not None and nearest_tm_m <= 12.0:
            exposure_label = "协同架枪"
        elif route_metrics["distance_m"] >= 65.0:
            exposure_label = "回防补位"
        else:
            exposure_label = "默认控图"

        pos_score = 80.0
        if survived:
            pos_score += 8.0
        if r_kill_count >= 1:
            pos_score += min(12.0, r_kill_count * 5.0)
        if early_death:
            pos_score -= 22.0
        if untraded_death:
            pos_score -= 14.0
        if nearest_tm_m is not None and nearest_tm_m > 18.0 and not survived and r_kill_count == 0:
            pos_score -= 8.0
        elif nearest_tm_m is not None and nearest_tm_m <= 12.0:
            pos_score += 5.0
        pos_score_i = _clamp_score(pos_score)
        dim_score_lists["positioning"].append(pos_score_i)

        pos_summary = f"主活动区域 {primary_zone}（{exposure_label}）"
        if early_death:
            pos_summary += f"，开局 {first_contact_sec or alive_sec:.1f}s 无击杀早亡"
        elif untraded_death:
            pos_summary += "，阵亡后未能形成队友补枪"
        elif survived:
            pos_summary += "，站位稳健并存活至回合结束"
        if nearest_tm_m is not None:
            pos_summary += f"，关键节点最近队友 {nearest_tm_m:.1f}m。"
        else:
            pos_summary += "。"

        # --- 3. Shooting Quality ---
        r_shot_count = len(r_shots)
        r_hit_ticks = [h["tick"] for h in r_hurts]
        r_kill_ticks = [k["tick"] for k in r_kills]

        # Match hits/shots: a firearm hurt within 0..4 ticks of a shot counts as hit
        matched_hits = 0
        used_hurt_idx: Set[int] = set()
        for s in r_shots:
            st = s["tick"]
            for hi, ht in enumerate(r_hit_ticks):
                if hi not in used_hurt_idx and 0 <= ht - st <= 4:
                    used_hurt_idx.add(hi)
                    matched_hits += 1
                    break

        r_hits = max(matched_hits, min(r_shot_count, len(r_hurts)))
        r_hit_rate = round((r_hits * 100.0 / r_shot_count), 1) if r_shot_count > 0 else 0.0

        tap_cnt = sum(1 for b in r_bursts if len(b) == 1)
        burst_cnt = sum(1 for b in r_bursts if 2 <= len(b) <= 4)
        spray_cnt = sum(1 for b in r_bursts if len(b) >= 5)

        r_flashed_shots = 0
        r_air_shots = 0
        for s in r_shots:
            sn = target_snap.get(s["tick"])
            if sn:
                if sn["flash_duration"] > 0.5:
                    r_flashed_shots += 1
                if sn["is_airborne"]:
                    r_air_shots += 1

        total_shots += r_shot_count
        total_hits += r_hits
        total_kills += r_kill_count
        total_hs_kills += r_hs_count
        total_flashed_shots += r_flashed_shots

        if r_shot_count == 0:
            shoot_score_i = 75
            shoot_summary = "本回合未开火（保枪/未接敌）。"
        else:
            sh_score = 62.0 + min(26.0, r_hit_rate * 0.9) + min(12.0, r_hs_count * 6.0)
            sh_score -= min(15.0, r_flashed_shots * 4.0)
            sh_score -= min(12.0, r_air_shots * 4.0)
            if r_kill_count >= 2:
                sh_score += 6.0
            shoot_score_i = _clamp_score(sh_score)
            shoot_summary = (
                f"开火 {r_shot_count} 发命中 {r_hits} 发（命中率 {r_hit_rate:.1f}%），"
                f"单点 {tap_cnt} / 短点 {burst_cnt} / 扫射 {spray_cnt} 次。"
            )
            if r_flashed_shots > 0:
                shoot_summary += f" 致盲开火 {r_flashed_shots} 发。"
        dim_score_lists["shooting"].append(shoot_score_i)

        # --- 4. Counter-Strafe Quality (Precision First Shots) ---
        shots_detail: List[Dict[str, Any]] = []
        r_perfect = 0
        r_good = 0
        r_bad = 0
        r_crouch_shots = 0
        r_first_speeds: List[float] = []
        r_settle_vals: List[float] = []
        bad_strafe_events: List[Dict[str, Any]] = []

        for fs in r_prec_firsts:
            st = fs["tick"]
            w_disp = fs["weapon"]
            sn = target_snap.get(st)
            spd = _instant_speed_at(st)
            crouched = bool(sn and sn["duck_amount"] >= 0.45)
            airborne = bool(sn and sn["is_airborne"])
            rating, threshold = classify_counter_strafe(w_disp, spd, crouched=crouched, airborne=airborne)
            settle_ms = _estimate_settle_ms(st, threshold)

            is_hit = any(0 <= ht - st <= 4 for ht in r_hit_ticks)
            is_kill = any(0 <= kt - st <= 4 for kt in r_kill_ticks)

            if rating == "perfect":
                r_perfect += 1
            elif rating == "good":
                r_good += 1
            else:
                r_bad += 1
                if sn:
                    bad_strafe_events.append(
                        {
                            "tick": st,
                            "x": round(sn["x"], 1),
                            "y": round(sn["y"], 1),
                            "type": "bad_strafe",
                            "label": f"移动开枪 {w_disp} ({spd:.0f} u/s)",
                            "quality": "bad",
                        }
                    )

            if crouched:
                r_crouch_shots += 1
            r_first_speeds.append(spd)
            all_first_shot_speeds.append(spd)
            if settle_ms is not None:
                r_settle_vals.append(settle_ms)
                all_settle_ms.append(settle_ms)

            shots_detail.append(
                {
                    "tick": st,
                    "time_sec": round(max(0.0, (st - freeze_t) / float(tickrate)), 1),
                    "weapon": w_disp,
                    "speed": spd,
                    "threshold": threshold,
                    "rating": rating,
                    "crouched": crouched,
                    "airborne": airborne,
                    "settle_ms": settle_ms,
                    "hit": is_hit,
                    "kill": is_kill,
                }
            )

        r_prec_cnt = len(shots_detail)
        total_precision_first_shots += r_prec_cnt
        total_cs_perfect += r_perfect
        total_cs_good += r_good
        total_cs_bad += r_bad
        total_cs_crouch += r_crouch_shots

        r_good_pct = round(((r_perfect + r_good) * 100.0 / r_prec_cnt), 1) if r_prec_cnt > 0 else 100.0
        r_avg_fs_spd = round(sum(r_first_speeds) / float(len(r_first_speeds)), 1) if r_first_speeds else 0.0
        r_avg_settle = round(sum(r_settle_vals) / float(len(r_settle_vals)), 1) if r_settle_vals else 0.0

        if r_prec_cnt == 0:
            cs_score_i = 78
            cs_summary = "本回合无精准武器首枪样本。"
        else:
            cs_raw = r_good_pct * 0.85 + (r_perfect * 100.0 / r_prec_cnt) * 0.15
            if r_avg_fs_spd <= 35.0:
                cs_raw += 4.0
            elif r_avg_fs_spd > 110.0:
                cs_raw -= 8.0
            cs_score_i = _clamp_score(cs_raw)
            cs_summary = (
                f"精准首枪 {r_prec_cnt} 次，急停合格率 {r_good_pct:.1f}%（完美 {r_perfect} / 合格 {r_good} / 移动开枪 {r_bad}），"
                f"均速 {r_avg_fs_spd:.1f} u/s。"
            )
        dim_score_lists["counter_strafe"].append(cs_score_i)

        # --- 5. Movement & Routing Scores + Round Key Events ---
        move_score = 82.0
        if run_pct > 75.0 and walk_pct < 8.0 and not survived:
            move_score -= 12.0
        if crouch_pct > 25.0:
            move_score -= 10.0
        if air_pct > 10.0:
            move_score -= 8.0
        if 12.0 <= walk_pct <= 45.0:
            move_score += 6.0
        move_score_i = _clamp_score(move_score)
        dim_score_lists["movement"].append(move_score_i)

        move_summary = f"奔跑 {run_pct:.0f}% / 静步 {walk_pct:.0f}% / 蹲伏 {crouch_pct:.0f}% / 跳跃 {air_pct:.0f}% / 静止 {idle_pct:.0f}%，均速 {avg_speed:.0f} u/s。"

        route_score = 82.0
        if route_metrics["backtrack_ratio"] > 0.30:
            route_score -= 14.0
        elif route_metrics["backtrack_ratio"] > 0.20:
            route_score -= 7.0
        if route_metrics["idle_sec"] > 40.0 and r_kill_count == 0:
            route_score -= 10.0
        if route_metrics["distance_m"] < 15.0 and early_death:
            route_score -= 8.0
        if r_kill_count >= 1 and survived:
            route_score += 6.0
        route_score_i = _clamp_score(route_score)
        dim_score_lists["routing"].append(route_score_i)

        route_summary = (
            f"移动距离 {route_metrics['distance_m']:.1f}m，静止架枪 {route_metrics['idle_sec']:.1f}s，"
            f"折返率 {route_metrics['backtrack_ratio'] * 100:.0f}%。"
        )

        # Key spatial events for 2D round route canvas
        route_events: List[Dict[str, Any]] = []
        if first_contact_tick is not None:
            fc_snap = target_snap.get(first_contact_tick)
            if not fc_snap and path_points:
                fc_snap = min(path_points, key=lambda p: abs(p["tick"] - first_contact_tick))
            if fc_snap:
                route_events.append(
                    {
                        "tick": first_contact_tick,
                        "x": round(float(fc_snap["x"]), 1),
                        "y": round(float(fc_snap["y"]), 1),
                        "type": "first_contact",
                        "label": f"首次接敌 ({first_contact_sec:.1f}s)",
                        "quality": "info",
                    }
                )
        for k in r_kills:
            ksn = target_snap.get(k["tick"])
            if not ksn and path_points:
                ksn = min(path_points, key=lambda p: abs(p["tick"] - k["tick"]))
            if ksn:
                hs_tag = " 爆头" if k["headshot"] else ""
                route_events.append(
                    {
                        "tick": k["tick"],
                        "x": round(float(ksn["x"]), 1),
                        "y": round(float(ksn["y"]), 1),
                        "type": "kill",
                        "label": f"击杀 {k['victim']} ({k['weapon']}{hs_tag})",
                        "quality": "good",
                    }
                )
        if death_ev is not None and death_t is not None:
            dsn = target_snap.get(death_t) or (path_points[-1] if path_points else None)
            if dsn:
                route_events.append(
                    {
                        "tick": death_t,
                        "x": round(float(dsn["x"]), 1),
                        "y": round(float(dsn["y"]), 1),
                        "type": "death",
                        "label": f"阵亡于 {death_ev['attacker']} ({death_ev['weapon']})",
                        "quality": "bad",
                    }
                )
        route_events.extend(bad_strafe_events[:5])
        route_events.sort(key=lambda e: e["tick"])

        # Per-round issues & quick suggestions
        r_issues: List[str] = []
        r_sugs: List[str] = []
        if r_bad >= 1:
            r_issues.append(f"出现 {r_bad} 次精准武器移动开枪失误（首枪均速 {r_avg_fs_spd:.0f} u/s）")
            r_sugs.append("接敌瞬间先完成反方向键急停再开第一枪，可点击下方红标首枪明细复制 Tick 进游戏复看。")
        if early_death:
            r_issues.append(f"开局 {first_contact_sec or alive_sec:.1f}s 无击杀早亡（{exposure_label}）")
            r_sugs.append("避免无道具孤立前压，先用道具探信息或等待队友同步。")
        if untraded_death and not early_death:
            r_issues.append("阵亡后 4 秒内无队友能完成补枪")
            r_sugs.append("对枪前留意小地图队友距离，尽量保持在可互相补枪的 8~12m 协同位。")
        if r_flashed_shots >= 2:
            r_issues.append(f"致盲状态下开火 {r_flashed_shots} 发")
            r_sugs.append("吃闪瞬间优先撤回掩体，避免白屏扫射暴露位置。")
        if route_metrics["backtrack_ratio"] >= 0.28:
            r_issues.append(f"走位折返较多（折返率 {route_metrics['backtrack_ratio'] * 100:.0f}%）")
            r_sugs.append("明确默认控图与转点路线，减少中段犹豫反复折返。")
        if not r_issues:
            r_sugs.append("本回合整体站位与急停节奏良好，保持该对枪纪律。")

        round_score = _clamp_score(
            pos_score_i * 0.25
            + route_score_i * 0.15
            + move_score_i * 0.15
            + shoot_score_i * 0.20
            + cs_score_i * 0.25
        )

        round_reviews.append(
            {
                "round_num": rnum,
                "side": side,
                "winner": winner,
                "survived": survived,
                "start_tick": start_t,
                "freeze_end_tick": freeze_t,
                "end_tick": end_t,
                "death_tick": death_t,
                "alive_sec": alive_sec,
                "kills": r_kill_count,
                "damage": r_damage,
                "round_score": round_score,
                "positioning": {
                    "score": pos_score_i,
                    "primary_zone": primary_zone,
                    "early_death": early_death,
                    "untraded_death": untraded_death,
                    "nearest_teammate_dist_m": nearest_tm_m,
                    "exposure_label": exposure_label,
                    "first_contact_sec": first_contact_sec,
                    "summary": pos_summary,
                },
                "routing": {
                    "score": route_score_i,
                    "distance_m": route_metrics["distance_m"],
                    "idle_sec": route_metrics["idle_sec"],
                    "backtrack_ratio": route_metrics["backtrack_ratio"],
                    "bounds": match_bounds,
                    "path": path_points,
                    "events": route_events,
                    "summary": route_summary,
                },
                "movement": {
                    "score": move_score_i,
                    "walk_pct": walk_pct,
                    "run_pct": run_pct,
                    "crouch_pct": crouch_pct,
                    "air_pct": air_pct,
                    "idle_pct": idle_pct,
                    "avg_speed": avg_speed,
                    "max_speed": max_speed,
                    "summary": move_summary,
                },
                "shooting": {
                    "score": shoot_score_i,
                    "shots": r_shot_count,
                    "hits": r_hits,
                    "hit_rate_pct": r_hit_rate,
                    "hs_kills": r_hs_count,
                    "bursts": len(r_bursts),
                    "tap_burst_spray": {"tap": tap_cnt, "burst": burst_cnt, "spray": spray_cnt},
                    "flashed_shots": r_flashed_shots,
                    "air_shots": r_air_shots,
                    "summary": shoot_summary,
                },
                "counter_strafe": {
                    "score": cs_score_i,
                    "precision_first_shots": r_prec_cnt,
                    "perfect_count": r_perfect,
                    "good_count": r_good,
                    "bad_count": r_bad,
                    "good_pct": r_good_pct,
                    "avg_first_shot_speed": r_avg_fs_spd,
                    "avg_settle_ms": r_avg_settle,
                    "crouch_shot_count": r_crouch_shots,
                    "shots_detail": shots_detail,
                    "summary": cs_summary,
                },
                "issues": r_issues,
                "suggestions": r_sugs,
            }
        )

    # ------------------------------------------------------------------
    # Match-wide summary aggregation
    # ------------------------------------------------------------------
    rounds_played = max(1, len(round_reviews))
    m_mode_total = max(1, sum(total_mode_counts.values()))
    cs_good_pct = (
        round(((total_cs_perfect + total_cs_good) * 100.0 / total_precision_first_shots), 1)
        if total_precision_first_shots > 0
        else 100.0
    )
    cs_perf_pct = (
        round((total_cs_perfect * 100.0 / total_precision_first_shots), 1)
        if total_precision_first_shots > 0
        else 0.0
    )

    summary_stats = {
        "rounds_played": len(round_reviews),
        "survival_rate": round(total_survived * 100.0 / rounds_played, 1),
        "opening_duels": total_opening_duels,
        "opening_wins": total_opening_wins,
        "early_deaths": total_early_deaths,
        "untraded_deaths": total_untraded_deaths,
        "total_distance_m": round(total_distance_m, 1),
        "walk_pct": round(total_mode_counts["walk"] * 100.0 / m_mode_total, 1),
        "run_pct": round(total_mode_counts["run"] * 100.0 / m_mode_total, 1),
        "crouch_pct": round(total_mode_counts["crouch"] * 100.0 / m_mode_total, 1),
        "air_pct": round(total_mode_counts["air"] * 100.0 / m_mode_total, 1),
        "idle_pct": round(total_mode_counts["idle"] * 100.0 / m_mode_total, 1),
        "total_shots": total_shots,
        "precision_first_shots": total_precision_first_shots,
        "hit_rate_pct": round(total_hits * 100.0 / total_shots, 1) if total_shots > 0 else 0.0,
        "hs_rate_pct": round(total_hs_kills * 100.0 / total_kills, 1) if total_kills > 0 else 0.0,
        "avg_shots_per_kill": round(total_shots / float(total_kills), 1) if total_kills > 0 else float(total_shots),
        "counter_strafe_good_pct": cs_good_pct,
        "counter_strafe_perfect_pct": cs_perf_pct,
        "avg_first_shot_speed": (
            round(sum(all_first_shot_speeds) / float(len(all_first_shot_speeds)), 1)
            if all_first_shot_speeds
            else 0.0
        ),
        "moving_fire_count": total_cs_bad,
        "crouch_spray_pct": (
            round(total_cs_crouch * 100.0 / total_precision_first_shots, 1)
            if total_precision_first_shots > 0
            else 0.0
        ),
        "flashed_shots": total_flashed_shots,
        "avg_settle_ms": (
            round(sum(all_settle_ms) / float(len(all_settle_ms)), 1) if all_settle_ms else 0.0
        ),
    }

    summary_scores = {
        k: _clamp_score(sum(v) / float(len(v))) if v else 75
        for k, v in dim_score_lists.items()
    }
    # Anchor counter_strafe match score closely to match-wide precision good_pct when sufficient samples exist
    if total_precision_first_shots >= 5:
        summary_scores["counter_strafe"] = _clamp_score(
            summary_scores["counter_strafe"] * 0.4 + (cs_good_pct * 0.85 + cs_perf_pct * 0.15) * 0.6
        )

    overall_score = _clamp_score(
        summary_scores["positioning"] * 0.24
        + summary_scores["routing"] * 0.15
        + summary_scores["movement"] * 0.15
        + summary_scores["shooting"] * 0.21
        + summary_scores["counter_strafe"] * 0.25
    )
    grade = _grade_from_score(overall_score)

    strengths, weaknesses, suggestions = generate_coaching_feedback(
        summary_scores, summary_stats, round_reviews
    )

    return {
        "demo_id": demo_id,
        "demo_filename": demo_filename,
        "demo_path": os.path.abspath(demo_path),
        "map_name": map_name,
        "tickrate": tickrate,
        "players": selector_players,
        "selected_player": {
            "steamid": target_sid,
            "name": target_name,
            "team": selected.get("team") or "",
        },
        "summary": {
            "overall_score": overall_score,
            "grade": grade,
            "scores": summary_scores,
            "stats": summary_stats,
            "strengths": strengths,
            "weaknesses": weaknesses,
            "suggestions": suggestions,
        },
        "rounds": round_reviews,
    }


def export_review_markdown(review: Dict[str, Any]) -> Dict[str, str]:
    """Render a clean Chinese Markdown coaching report for download/sharing."""
    player = review.get("selected_player") or {}
    summary = review.get("summary") or {}
    scores = summary.get("scores") or {}
    stats = summary.get("stats") or {}
    rounds = review.get("rounds") or []

    pname = player.get("name") or "Player"
    map_name = review.get("map_name") or "unknown"
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    safe_player = "".join(ch if ch.isalnum() or ch in ("_", "-") else "_" for ch in pname)[:24] or "player"
    filename = f"review_{map_name}_{safe_player}_{stamp}.md"

    lines: List[str] = [
        f"# CS2 比赛深度复盘报告 — {pname}",
        "",
        f"- **录像文件**: `{review.get('demo_filename', '')}`",
        f"- **地图**: `{map_name}` | **Tickrate**: `{review.get('tickrate', 64)} tick`",
        f"- **综合评分**: **{summary.get('overall_score', 0)} / 100 ({summary.get('grade', 'B')})**",
        f"- **生成时间**: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')}",
        "",
        "## 一、五维能力评分",
        "",
        "| 维度 | 评分 | 核心指标 |",
        "| --- | :---: | --- |",
        f"| 选位与站位 | **{scores.get('positioning', 0)}** | 存活率 {stats.get('survival_rate', 0)}% · 早亡 {stats.get('early_deaths', 0)} 次 · 无补枪阵亡 {stats.get('untraded_deaths', 0)} 次 |",
        f"| 行走路线 | **{scores.get('routing', 0)}** | 总跑动距离 {stats.get('total_distance_m', 0)} m · 共 {stats.get('rounds_played', 0)} 回合 |",
        f"| 行走方式 | **{scores.get('movement', 0)}** | 奔跑 {stats.get('run_pct', 0)}% / 静步 {stats.get('walk_pct', 0)}% / 蹲伏 {stats.get('crouch_pct', 0)}% / 跳跃 {stats.get('air_pct', 0)}% / 静止 {stats.get('idle_pct', 0)}% |",
        f"| 开枪质量 | **{scores.get('shooting', 0)}** | 命中率 {stats.get('hit_rate_pct', 0)}% · 爆头率 {stats.get('hs_rate_pct', 0)}% · 致盲开火 {stats.get('flashed_shots', 0)} 发 |",
        f"| 急停质量 | **{scores.get('counter_strafe', 0)}** | 急停合格率 {stats.get('counter_strafe_good_pct', 0)}%（完美 {stats.get('counter_strafe_perfect_pct', 0)}%）· 首枪均速 {stats.get('avg_first_shot_speed', 0)} u/s |",
        "",
        "## 二、本场优势与核心短板",
        "",
        "### 优势亮点",
    ]
    for s in summary.get("strengths") or []:
        lines.append(f"- {s}")

    lines.extend(["", "### 核心短板"])
    for w in summary.get("weaknesses") or []:
        lines.append(f"- {w}")

    lines.extend(["", "## 三、针对性改进建议与训练处方", ""])
    prio_zh = {"high": "高优先级", "medium": "中优先级", "low": "低优先级"}
    for idx, sug in enumerate(summary.get("suggestions") or [], start=1):
        r_list = ", ".join(f"R{rn}" for rn in (sug.get("rounds") or [])) or "全局"
        lines.extend(
            [
                f"### {idx}. [{prio_zh.get(sug.get('priority', 'low'), '建议')}] {sug.get('title', '')}",
                f"- **数据依据**: {sug.get('evidence', '')}",
                f"- **实战建议**: {sug.get('advice', '')}",
                f"- **训练处方**: {sug.get('drill', '')}",
                f"- **重点复盘回合**: {r_list}",
                "",
            ]
        )

    lines.extend(
        [
            "## 四、逐回合复盘明细",
            "",
            "| 回合 | 阵营 | 存活 | K/伤 | 评分 | 选位/区域 | 急停合格率 | 首枪均速 | 主要问题 |",
            "| :---: | :---: | :---: | :---: | :---: | --- | :---: | :---: | --- |",
        ]
    )
    for r in rounds:
        pos = r.get("positioning") or {}
        cs = r.get("counter_strafe") or {}
        issues_str = "；".join(r.get("issues") or []) or "表现稳健"
        surv = "存活" if r.get("survived") else "阵亡"
        lines.append(
            f"| R{r.get('round_num')} | {r.get('side', '-')} | {surv} | {r.get('kills', 0)}/{r.get('damage', 0)} "
            f"| **{r.get('round_score', 0)}** | {pos.get('primary_zone', '-')}（{pos.get('exposure_label', '-')}） "
            f"| {cs.get('good_pct', 100)}% ({cs.get('precision_first_shots', 0)}枪) | {cs.get('avg_first_shot_speed', 0)} u/s | {issues_str} |"
        )

    return {"filename": filename, "content": "\n".join(lines) + "\n"}
