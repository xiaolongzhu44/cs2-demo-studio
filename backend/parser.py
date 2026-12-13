"""Deep CS2 demo parser and 2D tactical radar replay extractor powered by demoparser2."""

from __future__ import annotations

import math
import os
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple

try:
    from demoparser2 import DemoParser  # type: ignore
    DEMOPARSER2_AVAILABLE = True
except Exception:  # pragma: no cover
    DemoParser = None  # type: ignore
    DEMOPARSER2_AVAILABLE = False

from backend.archive import is_archive_demo_path, resolve_playable_demo_path
from backend.highlights import detect_highlights, normalize_team, normalize_weapon
from backend.scanner import peek_demo_header


class DemoParseError(Exception):
    """User-friendly demo parsing exception (Chinese error messages)."""


# Fallback radar bounds for popular CS2 maps when player coordinates are sparse
DEFAULT_MAP_BOUNDS: Dict[str, Dict[str, float]] = {
    "de_mirage": {"min_x": -3230.0, "max_x": 1910.0, "min_y": -3400.0, "max_y": 1713.0},
    "de_inferno": {"min_x": -2087.0, "max_x": 2900.0, "min_y": -1100.0, "max_y": 3870.0},
    "de_dust2": {"min_x": -2476.0, "max_x": 2050.0, "min_y": -1250.0, "max_y": 3239.0},
    "de_nuke": {"min_x": -3453.0, "max_x": 3600.0, "min_y": -4200.0, "max_y": 2887.0},
    "de_ancient": {"min_x": -2953.0, "max_x": 2160.0, "min_y": -2900.0, "max_y": 2164.0},
    "de_anubis": {"min_x": -2796.0, "max_x": 2500.0, "min_y": -2000.0, "max_y": 3328.0},
    "de_overpass": {"min_x": -4831.0, "max_x": 500.0, "min_y": -3600.0, "max_y": 1781.0},
    "de_vertigo": {"min_x": -3168.0, "max_x": 950.0, "min_y": -2300.0, "max_y": 1762.0},
    "de_train": {"min_x": -2477.0, "max_x": 2300.0, "min_y": -2400.0, "max_y": 2392.0},
}


def _clean_scalar(val: Any) -> Any:
    if val is None:
        return None
    if isinstance(val, float) and (math.isnan(val) or math.isinf(val)):
        return None
    # Handle numpy / pandas scalar types without importing numpy directly
    if hasattr(val, "item") and callable(val.item):
        try:
            v = val.item()
            if isinstance(v, float) and (math.isnan(v) or math.isinf(v)):
                return None
            return v
        except Exception:
            pass
    return val


def _df_to_records(df: Any) -> List[Dict[str, Any]]:
    if df is None:
        return []
    if isinstance(df, list):
        return [dict(item) for item in df if isinstance(item, dict)]
    if hasattr(df, "empty") and df.empty:
        return []
    if hasattr(df, "to_dict"):
        raw_list = df.to_dict(orient="records")
        cleaned: List[Dict[str, Any]] = []
        for row in raw_list:
            cleaned.append({str(k): _clean_scalar(v) for k, v in row.items()})
        return cleaned
    return []


def _safe_int(val: Any, default: int = 0) -> int:
    val = _clean_scalar(val)
    if val is None or val == "":
        return default
    try:
        return int(val)
    except (ValueError, TypeError):
        try:
            return int(float(val))
        except (ValueError, TypeError):
            return default


def _safe_float(val: Any, default: float = 0.0) -> float:
    val = _clean_scalar(val)
    if val is None or val == "":
        return default
    try:
        return float(val)
    except (ValueError, TypeError):
        return default


def _safe_bool(val: Any) -> bool:
    val = _clean_scalar(val)
    if isinstance(val, bool):
        return val
    if isinstance(val, (int, float)):
        return val > 0
    if isinstance(val, str):
        return val.strip().lower() in ("1", "true", "yes")
    return False


def _validate_demo_for_deep_parse(demo_path: str) -> Dict[str, Any]:
    if not demo_path or not os.path.isfile(demo_path):
        raise DemoParseError(f"Demo 文件不存在或已被移动：{demo_path}")
    try:
        size = os.path.getsize(demo_path)
    except OSError as exc:
        raise DemoParseError(f"无法读取 Demo 文件：{exc}") from exc
    if size < 16:
        raise DemoParseError("Demo 文件内容为空或已损坏（文件过小）")

    header_peek = peek_demo_header(demo_path)
    engine = header_peek.get("engine", "unknown")
    if engine == "source1":
        raise DemoParseError("该文件为 CS:GO (Source 1 / HL2DEMO) 旧版录像，当前仅支持 CS2 (Source 2) Demo 深度解析")
    if engine != "source2":
        raise DemoParseError("无法识别的 Demo 文件格式（缺少 PBDEMS2 文件头），文件可能已损坏或非 CS2 录像")
    if not DEMOPARSER2_AVAILABLE or DemoParser is None:
        raise DemoParseError("demoparser2 解析引擎未安装，无法解析 CS2 Demo")

    return header_peek


def _parse_event_safe(
    parser: Any,
    event_name: str,
    player_props: Optional[List[str]] = None,
    other_props: Optional[List[str]] = None,
) -> List[Dict[str, Any]]:
    try:
        kwargs: Dict[str, Any] = {}
        if player_props:
            kwargs["player"] = player_props
        if other_props:
            kwargs["other"] = other_props
        df = parser.parse_event(event_name, **kwargs)
        return _df_to_records(df)
    except Exception:
        # Retry without extra props in case a field is unavailable in a specific CS2 build
        try:
            df = parser.parse_event(event_name)
            return _df_to_records(df)
        except Exception:
            return []


def _format_kill_event(ev: Dict[str, Any]) -> Dict[str, Any]:
    attacker = str(ev.get("attacker_name") or "").strip()
    victim = str(ev.get("user_name") or "").strip()
    attacker_sid = str(ev.get("attacker_steamid") or "").strip()
    victim_sid = str(ev.get("user_steamid") or "").strip()

    attacker_team = normalize_team(
        ev.get("attacker_team_num") if ev.get("attacker_team_num") is not None else ev.get("attacker_team_name")
    )
    victim_team = normalize_team(
        ev.get("user_team_num") if ev.get("user_team_num") is not None else ev.get("user_team_name")
    )

    penetrated = _safe_int(ev.get("penetrated"), 0)
    return {
        "tick": _safe_int(ev.get("tick"), 0),
        "attacker": attacker,
        "attacker_steamid": attacker_sid,
        "victim": victim,
        "victim_steamid": victim_sid,
        "assister": str(ev.get("assister_name") or "").strip(),
        "assister_steamid": str(ev.get("assister_steamid") or "").strip(),
        "weapon": str(ev.get("weapon") or ""),
        "headshot": _safe_bool(ev.get("headshot")),
        "wallbang": penetrated > 0,
        "penetrated": penetrated,
        "thrusmoke": _safe_bool(ev.get("thrusmoke")),
        "noscope": _safe_bool(ev.get("noscope")),
        "blind": _safe_bool(ev.get("attackerblind")),
        "airshot": _safe_bool(ev.get("attackerinair")),
        "attacker_team": attacker_team,
        "victim_team": victim_team,
        "total_rounds_played": _safe_int(ev.get("total_rounds_played"), -1),
    }


def _build_rounds(
    round_starts: List[Dict[str, Any]],
    freeze_ends: List[Dict[str, Any]],
    round_ends: List[Dict[str, Any]],
    kills: List[Dict[str, Any]],
    max_tick: int,
) -> Tuple[List[Dict[str, Any]], int, int]:
    """Reconstruct ordered round boundaries and running CT/T scores."""
    starts = sorted(round_starts, key=lambda x: _safe_int(x.get("tick"), 0))
    freezes = sorted(freeze_ends, key=lambda x: _safe_int(x.get("tick"), 0))
    ends = sorted(round_ends, key=lambda x: _safe_int(x.get("tick"), 0))

    # Filter out warmup rounds: keep round_starts that have a corresponding round_end (or after last match restart)
    rounds: List[Dict[str, Any]] = []
    ct_score = 0
    t_score = 0

    if ends:
        # Pair each round_end with the closest preceding round_start
        start_ticks = [_safe_int(s.get("tick"), 0) for s in starts]
        freeze_ticks = [_safe_int(f.get("tick"), 0) for f in freezes]
        prev_end_tick = 0

        for idx, re_ev in enumerate(ends, start=1):
            end_tick = _safe_int(re_ev.get("tick"), 0)
            if end_tick <= prev_end_tick and prev_end_tick > 0:
                continue

            # Find last start_tick between prev_end_tick and end_tick
            cand_starts = [t for t in start_ticks if prev_end_tick <= t <= end_tick]
            start_tick = cand_starts[-1] if cand_starts else prev_end_tick

            cand_freezes = [t for t in freeze_ticks if start_tick <= t <= end_tick]
            freeze_end_tick = cand_freezes[-1] if cand_freezes else start_tick

            winner = normalize_team(re_ev.get("winner"))
            if winner == "CT":
                ct_score += 1
            elif winner == "T":
                t_score += 1

            reason = str(re_ev.get("reason") or re_ev.get("message") or "")
            rounds.append(
                {
                    "round_num": len(rounds) + 1,
                    "start_tick": start_tick,
                    "freeze_end_tick": freeze_end_tick,
                    "end_tick": end_tick,
                    "winner": winner,
                    "reason": reason,
                    "ct_score": ct_score,
                    "t_score": t_score,
                    "kills_count": 0,
                }
            )
            prev_end_tick = end_tick
    elif starts:
        for idx, rs_ev in enumerate(starts, start=1):
            st = _safe_int(rs_ev.get("tick"), 0)
            next_st = _safe_int(starts[idx].get("tick"), max_tick) if idx < len(starts) else max_tick
            rounds.append(
                {
                    "round_num": idx,
                    "start_tick": st,
                    "freeze_end_tick": st,
                    "end_tick": max(st, next_st),
                    "winner": "",
                    "reason": "",
                    "ct_score": 0,
                    "t_score": 0,
                    "kills_count": 0,
                }
            )
    else:
        # Single synthetic round covering all ticks
        rounds.append(
            {
                "round_num": 1,
                "start_tick": 0,
                "freeze_end_tick": 0,
                "end_tick": max_tick,
                "winner": "",
                "reason": "",
                "ct_score": 0,
                "t_score": 0,
                "kills_count": 0,
            }
        )

    # Assign round_num to kills and count kills per round
    for k in kills:
        kt = k["tick"]
        assigned = None
        for r in rounds:
            if r["start_tick"] <= kt <= r["end_tick"] + 320:  # include post-round kills up to 5s after round_end
                assigned = r
                break
        if assigned is None:
            for r in reversed(rounds):
                if r["start_tick"] <= kt:
                    assigned = r
                    break
        if assigned is None and rounds:
            assigned = rounds[0]
        if assigned is not None:
            k["round_num"] = assigned["round_num"]
            assigned["kills_count"] += 1

    return rounds, ct_score, t_score


def resolve_and_validate_demo(demo_path: str) -> Tuple[str, Dict[str, Any]]:
    """
    Validate demo file (raw .dem/.demo or compressed .zip/.gz/.bz2) and return
    `(playable_dem_path, header_peek)`. Transparently extracts archive demos into cache.
    """
    header_peek = _validate_demo_for_deep_parse(demo_path)
    if is_archive_demo_path(demo_path):
        try:
            playable_path = resolve_playable_demo_path(demo_path)
        except Exception as exc:
            raise DemoParseError(f"解压压缩包 Demo 失败：{exc}") from exc
        return playable_path, header_peek
    return demo_path, header_peek


def parse_demo_file(demo_id: int, demo_path: str) -> Dict[str, Any]:
    """
    Deeply parse a CS2 Source 2 demo file (or compressed .zip/.gz/.bz2 demo archive) via demoparser2.
    Returns dict with keys: summary, players, rounds, highlights.
    """
    playable_path, header_peek = resolve_and_validate_demo(demo_path)

    try:
        parser = DemoParser(playable_path)
        raw_header = parser.parse_header() or {}
    except Exception as exc:
        raise DemoParseError(f"解析 Demo 文件头失败，文件可能已损坏：{exc}") from exc

    map_name = str(raw_header.get("map_name") or header_peek.get("map_name") or "")
    server_name = str(raw_header.get("server_name") or header_peek.get("server_name") or "")
    client_name = str(raw_header.get("client_name") or header_peek.get("client_name") or "")

    # Parse game events
    deaths_raw = _parse_event_safe(
        parser,
        "player_death",
        player_props=["team_num", "team_name"],
        other_props=["total_rounds_played"],
    )
    round_starts = _parse_event_safe(parser, "round_start")
    freeze_ends = _parse_event_safe(parser, "round_freeze_end")
    round_ends = _parse_event_safe(parser, "round_end")
    hurts_raw = _parse_event_safe(
        parser,
        "player_hurt",
        player_props=["team_num"],
    )

    try:
        player_info_rows = _df_to_records(parser.parse_player_info())
    except Exception:
        player_info_rows = []

    kills = [_format_kill_event(ev) for ev in deaths_raw]
    kills.sort(key=lambda x: x["tick"])

    # Determine tickrate & total ticks (CS2 is fixed 64 tick)
    tickrate = 64
    all_ticks = [k["tick"] for k in kills]
    all_ticks.extend(_safe_int(r.get("tick"), 0) for r in round_ends)
    all_ticks.extend(_safe_int(r.get("tick"), 0) for r in round_starts)
    total_ticks = max(all_ticks) if all_ticks else 0
    duration_sec = round(total_ticks / float(tickrate), 2) if total_ticks > 0 else 0.0

    rounds, score_ct, score_t = _build_rounds(round_starts, freeze_ends, round_ends, kills, total_ticks)

    # Detect highlights & per-player multi-kill/clutch feats
    demo_meta = {
        "id": demo_id,
        "filename": os.path.basename(demo_path),
        "path": os.path.abspath(demo_path),
        "map_name": map_name,
    }
    highlights, player_feats = detect_highlights(
        demo_meta=demo_meta,
        rounds=rounds,
        kills=kills,
        tickrate=tickrate,
    )

    # Build player scoreboard stats
    stats: Dict[str, Dict[str, Any]] = {}

    def _ensure_player(sid: str, name: str, team: str = "") -> Dict[str, Any]:
        key = sid or name
        if key not in stats:
            stats[key] = {
                "steamid": sid,
                "name": name or sid,
                "team": team,
                "kills": 0,
                "deaths": 0,
                "assists": 0,
                "hs_kills": 0,
                "damage": 0,
                "multi_3k": 0,
                "multi_4k": 0,
                "multi_5k": 0,
                "clutches": 0,
            }
        else:
            if name and not stats[key]["name"]:
                stats[key]["name"] = name
            if sid and not stats[key]["steamid"]:
                stats[key]["steamid"] = sid
            if team:
                stats[key]["team"] = team
        return stats[key]

    for p in player_info_rows:
        sid = str(p.get("steamid") or "").strip()
        name = str(p.get("name") or "").strip()
        team = normalize_team(p.get("team_number") if p.get("team_number") is not None else p.get("team_num"))
        if sid or name:
            _ensure_player(sid, name, team)

    for k in kills:
        a_sid, a_name, a_team = k["attacker_steamid"], k["attacker"], k["attacker_team"]
        v_sid, v_name, v_team = k["victim_steamid"], k["victim"], k["victim_team"]
        as_sid, as_name = k.get("assister_steamid", ""), k.get("assister", "")

        if v_sid or v_name:
            _ensure_player(v_sid, v_name, v_team)["deaths"] += 1

        is_self = (a_sid and v_sid and a_sid == v_sid) or (a_name and v_name and a_name == v_name)
        is_tk = bool(a_team and v_team and a_team == v_team)
        if (a_sid or a_name) and not is_self and not is_tk:
            ap = _ensure_player(a_sid, a_name, a_team)
            ap["kills"] += 1
            if k["headshot"]:
                ap["hs_kills"] += 1

        if (as_sid or as_name) and as_sid != a_sid and as_sid != v_sid:
            _ensure_player(as_sid, as_name)["assists"] += 1

    # Damage for ADR
    for h in hurts_raw:
        a_sid = str(h.get("attacker_steamid") or "").strip()
        a_name = str(h.get("attacker_name") or "").strip()
        v_sid = str(h.get("user_steamid") or "").strip()
        a_team = normalize_team(h.get("attacker_team_num"))
        v_team = normalize_team(h.get("user_team_num"))
        if not (a_sid or a_name) or (a_sid and a_sid == v_sid):
            continue
        if a_team and v_team and a_team == v_team:
            continue
        dmg = min(100, max(0, _safe_int(h.get("dmg_health"), 0)))
        _ensure_player(a_sid, a_name, a_team)["damage"] += dmg

    total_rounds = max(1, len(rounds))
    players_out: List[Dict[str, Any]] = []
    for key, st in stats.items():
        feats = player_feats.get(key) or player_feats.get(st["name"]) or {}
        k_cnt = st["kills"]
        hs_pct = round((st["hs_kills"] / k_cnt) * 100.0, 1) if k_cnt > 0 else 0.0
        adr = round(st["damage"] / float(total_rounds), 1)
        players_out.append(
            {
                "steamid": st["steamid"],
                "name": st["name"],
                "team": st["team"],
                "kills": k_cnt,
                "deaths": st["deaths"],
                "assists": st["assists"],
                "hs_kills": st["hs_kills"],
                "hs_pct": hs_pct,
                "adr": adr,
                "multi_3k": int(feats.get("multi_3k", 0)),
                "multi_4k": int(feats.get("multi_4k", 0)),
                "multi_5k": int(feats.get("multi_5k", 0)),
                "clutches": int(feats.get("clutches", 0)),
            }
        )

    players_out.sort(key=lambda p: (-p["kills"], -p["adr"], p["deaths"], p["name"]))

    summary = {
        "engine": "source2",
        "map_name": map_name,
        "server_name": server_name,
        "client_name": client_name,
        "duration_sec": duration_sec,
        "tickrate": tickrate,
        "total_ticks": total_ticks,
        "score_ct": score_ct,
        "score_t": score_t,
    }

    return {
        "summary": summary,
        "players": players_out,
        "rounds": rounds,
        "highlights": highlights,
    }


def extract_replay_frames(
    demo_path: str,
    start_tick: int,
    end_tick: int,
    step: int = 8,
) -> Dict[str, Any]:
    """
    Extract sampled player positions & killfeed for 2D tactical radar replay preview.
    Returns {map_name, tickrate, bounds, frames, kills}.
    """
    playable_path, header_peek = resolve_and_validate_demo(demo_path)
    start_tick = max(0, int(start_tick))
    end_tick = max(start_tick + 1, int(end_tick))
    step = max(1, int(step or 8))

    # Cap total sampled frames at ~450 to keep 2D radar preview snappy
    tick_span = end_tick - start_tick
    if tick_span // step > 450:
        step = max(step, tick_span // 450)

    wanted_ticks = list(range(start_tick, end_tick + 1, step))
    if wanted_ticks and wanted_ticks[-1] != end_tick:
        wanted_ticks.append(end_tick)

    try:
        parser = DemoParser(playable_path)
        raw_header = parser.parse_header() or {}
    except Exception as exc:
        raise DemoParseError(f"无法读取 Demo 回放数据：{exc}") from exc

    map_name = str(raw_header.get("map_name") or header_peek.get("map_name") or "")
    tickrate = 64

    # Try full property list first, then minimal fallback if a field isn't supported
    tick_rows: List[Dict[str, Any]] = []
    prop_sets = [
        ["X", "Y", "yaw", "health", "is_alive", "team_num", "active_weapon_name", "has_c4"],
        ["X", "Y", "yaw", "health", "is_alive", "team_num", "active_weapon_name"],
        ["X", "Y", "yaw", "health", "is_alive", "team_num"],
    ]
    for props in prop_sets:
        try:
            df = parser.parse_ticks(props, ticks=wanted_ticks)
            tick_rows = _df_to_records(df)
            break
        except Exception:
            continue

    # Group player snapshots by tick & compute coordinate bounds
    by_tick: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    xs: List[float] = []
    ys: List[float] = []

    for row in tick_rows:
        t = _safe_int(row.get("tick"), -1)
        if t < 0:
            continue
        x = row.get("X")
        y = row.get("Y")
        if x is None or y is None:
            continue
        xf = _safe_float(x, 0.0)
        yf = _safe_float(y, 0.0)
        hp = _safe_int(row.get("health"), 0)
        alive = _safe_bool(row.get("is_alive")) if row.get("is_alive") is not None else hp > 0
        team = normalize_team(row.get("team_num"))
        if team not in ("CT", "T"):
            continue
        if alive or (xf != 0.0 or yf != 0.0):
            xs.append(xf)
            ys.append(yf)

        by_tick[t].append(
            {
                "name": str(row.get("name") or ""),
                "steamid": str(row.get("steamid") or ""),
                "team": team,
                "x": round(xf, 2),
                "y": round(yf, 2),
                "yaw": round(_safe_float(row.get("yaw"), 0.0), 2),
                "hp": max(0, hp),
                "alive": alive,
                "weapon": normalize_weapon(row.get("active_weapon_name")),
                "has_c4": _safe_bool(row.get("has_c4")),
            }
        )

    frames = [
        {"tick": t, "players": by_tick[t]}
        for t in sorted(by_tick.keys())
    ]

    # Compute map bounds with padding
    if xs and ys:
        min_x, max_x = min(xs), max(xs)
        min_y, max_y = min(ys), max(ys)
        pad_x = max(250.0, (max_x - min_x) * 0.12)
        pad_y = max(250.0, (max_y - min_y) * 0.12)
        bounds = {
            "min_x": round(min_x - pad_x, 1),
            "max_x": round(max_x + pad_x, 1),
            "min_y": round(min_y - pad_y, 1),
            "max_y": round(max_y + pad_y, 1),
        }
    else:
        bounds = dict(
            DEFAULT_MAP_BOUNDS.get(
                map_name.lower(),
                {"min_x": -2500.0, "max_x": 2500.0, "min_y": -2500.0, "max_y": 2500.0},
            )
        )

    # Extract kills within [start_tick, end_tick] for synchronized Killfeed
    deaths_raw = _parse_event_safe(parser, "player_death", player_props=["team_num", "team_name"])
    kills_in_range: List[Dict[str, Any]] = []
    for ev in deaths_raw:
        k = _format_kill_event(ev)
        if start_tick <= k["tick"] <= end_tick:
            kills_in_range.append(
                {
                    "tick": k["tick"],
                    "attacker": k["attacker"],
                    "victim": k["victim"],
                    "weapon": normalize_weapon(k["weapon"]),
                    "headshot": k["headshot"],
                    "wallbang": k["wallbang"],
                    "thrusmoke": k["thrusmoke"],
                    "noscope": k["noscope"],
                    "blind": k["blind"],
                    "airshot": k["airshot"],
                    "attacker_team": k["attacker_team"],
                    "victim_team": k["victim_team"],
                }
            )
    kills_in_range.sort(key=lambda x: x["tick"])

    return {
        "map_name": map_name,
        "tickrate": tickrate,
        "bounds": bounds,
        "frames": frames,
        "kills": kills_in_range,
    }
