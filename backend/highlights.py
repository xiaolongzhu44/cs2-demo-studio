"""Fragmovie auto-highlight detection & hype scoring engine for CS2 Demo Studio."""

from __future__ import annotations

import hashlib
from collections import Counter, defaultdict
from typing import Any, Dict, Iterable, List, Optional, Set, Tuple

WEAPON_DISPLAY_MAP: Dict[str, str] = {
    "ak47": "AK-47",
    "awp": "AWP",
    "m4a1": "M4A4",
    "m4a1_silencer": "M4A1-S",
    "m4a1_silencer_off": "M4A1-S",
    "deagle": "Desert Eagle",
    "usp_silencer": "USP-S",
    "usp_silencer_off": "USP-S",
    "glock": "Glock-18",
    "hkp2000": "P2000",
    "p250": "P250",
    "fiveseven": "Five-SeveN",
    "tec9": "Tec-9",
    "cz75a": "CZ75-Auto",
    "elite": "Dual Berettas",
    "revolver": "R8 Revolver",
    "ssg08": "SSG 08",
    "scar20": "SCAR-20",
    "g3sg1": "G3SG1",
    "famas": "FAMAS",
    "galilar": "Galil AR",
    "aug": "AUG",
    "sg556": "SG 553",
    "mp9": "MP9",
    "mac10": "MAC-10",
    "mp7": "MP7",
    "mp5sd": "MP5-SD",
    "ump45": "UMP-45",
    "p90": "P90",
    "bizon": "PP-Bizon",
    "nova": "Nova",
    "xm1014": "XM1014",
    "mag7": "MAG-7",
    "sawedoff": "Sawed-Off",
    "m249": "M249",
    "negev": "Negev",
    "taser": "Zeus x27",
    "hegrenade": "HE Grenade",
    "inferno": "Molotov",
    "molotov": "Molotov",
    "incgrenade": "Incendiary",
    "flashbang": "Flashbang",
    "smokegrenade": "Smoke",
    "knife": "Knife",
    "knife_t": "Knife",
    "bayonet": "Knife",
}

KNIFE_KEYWORDS = (
    "knife",
    "bayonet",
    "karambit",
    "butterfly",
    "flip",
    "gut",
    "m9",
    "huntsman",
    "falchion",
    "bowie",
    "daggers",
    "stiletto",
    "talon",
    "ursus",
    "navaja",
    "skeleton",
    "nomad",
    "survival",
    "paracord",
    "classic",
    "kukri",
)

CLUTCH_BASE_SCORES: Dict[int, int] = {
    2: 78,
    3: 85,
    4: 92,
    5: 96,
}


def normalize_weapon(raw: Optional[str]) -> str:
    """Convert CS2 raw weapon class name into clean display label."""
    if not raw:
        return "Unknown"
    s = str(raw).strip()
    low = s.lower()
    if low.startswith("weapon_"):
        low = low[7:]
    if low in WEAPON_DISPLAY_MAP:
        return WEAPON_DISPLAY_MAP[low]
    if any(k in low for k in KNIFE_KEYWORDS):
        return "Knife"
    if "zeus" in low or "taser" in low:
        return "Zeus x27"
    return s[7:] if s.lower().startswith("weapon_") else s


def is_knife_weapon(raw: Optional[str]) -> bool:
    if not raw:
        return False
    low = str(raw).lower()
    return any(k in low for k in KNIFE_KEYWORDS)


def is_zeus_weapon(raw: Optional[str]) -> bool:
    if not raw:
        return False
    low = str(raw).lower()
    return "taser" in low or "zeus" in low


def normalize_team(raw: Any) -> str:
    """Normalize team number/string to 'CT', 'T', or ''."""
    if raw is None:
        return ""
    if isinstance(raw, (int, float)):
        ival = int(raw)
        if ival == 3:
            return "CT"
        if ival == 2:
            return "T"
        return ""
    s = str(raw).strip().upper()
    if s in ("CT", "COUNTERTERRORIST", "COUNTER-TERRORIST", "3", "TEAM_CT"):
        return "CT"
    if s in ("T", "TERRORIST", "TERRORISTS", "2", "TEAM_T"):
        return "T"
    return ""


def _bool_flag(kill: Dict[str, Any], *keys: str) -> bool:
    for k in keys:
        val = kill.get(k)
        if isinstance(val, bool):
            if val:
                return True
        elif isinstance(val, (int, float)):
            if val > 0:
                return True
        elif isinstance(val, str):
            if val.strip().lower() in ("1", "true", "yes"):
                return True
    return False


def _make_highlight_id(demo_id: str, round_num: int, player_key: str, first_tick: int) -> str:
    raw = f"{demo_id}:{round_num}:{player_key}:{first_tick}"
    return "hl_" + hashlib.sha1(raw.encode("utf-8", errors="ignore")).hexdigest()[:12]


def _assign_round_for_tick(tick: int, rounds: List[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not rounds:
        return None
    for r in rounds:
        st = int(r.get("start_tick", 0))
        et = int(r.get("end_tick", 0))
        if et >= st and st <= tick <= et:
            return r
    # Fallback to latest round whose start_tick <= tick
    candidate = None
    for r in rounds:
        if int(r.get("start_tick", 0)) <= tick:
            candidate = r
    return candidate or rounds[0]


def _detect_round_clutches(
    round_info: Dict[str, Any],
    round_deaths: List[Dict[str, Any]],
    match_rosters: Dict[str, Set[str]],
) -> Dict[str, int]:
    """
    Detect 1vN (N>=2) clutches in a single round.
    Returns mapping of {player_key: clutch_vs_count}.
    """
    if not round_deaths:
        return {}

    # Build starting alive sets per team
    alive: Dict[str, Set[str]] = {"CT": set(), "T": set()}

    # Seed from explicit round rosters if provided
    for team_key, field_name in (("CT", "ct_players"), ("T", "t_players")):
        if round_info.get(field_name):
            alive[team_key].update(str(p) for p in round_info[field_name] if p)

    # Seed from match rosters (up to standard 5v5) if round rosters weren't explicit
    for team_key in ("CT", "T"):
        if not alive[team_key] and match_rosters.get(team_key):
            alive[team_key].update(match_rosters[team_key])

    # Ensure every participant appearing in round_deaths is included on their team
    for d in round_deaths:
        at = normalize_team(d.get("attacker_team"))
        vt = normalize_team(d.get("victim_team"))
        akey = str(d.get("attacker_steamid") or d.get("attacker") or "")
        vkey = str(d.get("victim_steamid") or d.get("victim") or "")
        if at in alive and akey:
            alive[at].add(akey)
        if vt in alive and vkey:
            alive[vt].add(vkey)

    # Track peak 1vN situation faced by the last survivor of each team
    clutch_candidates: Dict[str, Tuple[str, int]] = {}  # player_key -> (team, max_enemies_faced)
    sorted_deaths = sorted(round_deaths, key=lambda x: int(x.get("tick", 0)))

    def _check_one_vs_n() -> None:
        for team_key, enemy_key in (("CT", "T"), ("T", "CT")):
            if len(alive[team_key]) == 1 and len(alive[enemy_key]) >= 2:
                sole_player = next(iter(alive[team_key]))
                enemies_left = len(alive[enemy_key])
                prev = clutch_candidates.get(sole_player)
                if prev is None or enemies_left > prev[1]:
                    clutch_candidates[sole_player] = (team_key, enemies_left)

    # Check before deaths (in case a minimal fixture only lists the 1vN kills)
    _check_one_vs_n()

    for d in sorted_deaths:
        vt = normalize_team(d.get("victim_team"))
        vkey = str(d.get("victim_steamid") or d.get("victim") or "")
        if vt in alive and vkey in alive[vt]:
            alive[vt].discard(vkey)
        _check_one_vs_n()

    winner = normalize_team(round_info.get("winner"))
    verified: Dict[str, int] = {}
    for pkey, (pteam, vs_n) in clutch_candidates.items():
        enemy_team = "T" if pteam == "CT" else "CT"
        won_round = (winner == pteam) or (winner == "" and len(alive[enemy_team]) == 0 and pkey in alive[pteam])
        # Player either stayed alive to win the round or killed all enemies (e.g. post-plant trade)
        if won_round and vs_n >= 2:
            verified[pkey] = min(5, vs_n)

    return verified


def detect_highlights(
    demo_meta: Dict[str, Any],
    rounds: List[Dict[str, Any]],
    kills: List[Dict[str, Any]],
    tickrate: int = 64,
    match_rosters: Optional[Dict[str, Set[str]]] = None,
) -> Tuple[List[Dict[str, Any]], Dict[str, Dict[str, int]]]:
    """
    Detect fragmovie highlights from parsed rounds and kill events.

    Returns:
      - highlights: list of HighlightClip dicts sorted by score desc
      - player_feats: {player_key: {"multi_3k": int, "multi_4k": int, "multi_5k": int, "clutches": int}}
    """
    tickrate = max(1, int(tickrate or 64))
    demo_id_raw = demo_meta.get("id", 0)
    try:
        demo_id = int(demo_id_raw)
    except (ValueError, TypeError):
        demo_id = 0
    demo_filename = str(demo_meta.get("filename", ""))
    demo_path = str(demo_meta.get("path", ""))
    map_name = str(demo_meta.get("map_name", ""))

    # Build round lookup
    rounds_by_num: Dict[int, Dict[str, Any]] = {}
    sorted_rounds = sorted(rounds, key=lambda r: int(r.get("round_num", 0)))
    for r in sorted_rounds:
        rounds_by_num[int(r.get("round_num", 0))] = r

    # Infer match rosters if not supplied
    inferred_rosters: Dict[str, Set[str]] = {"CT": set(), "T": set()}
    if match_rosters:
        inferred_rosters["CT"].update(match_rosters.get("CT", set()))
        inferred_rosters["T"].update(match_rosters.get("T", set()))
    else:
        # Infer from first half / per-round participants; keep per-round accurate by not mixing sides across halftime
        pass

    # Group all deaths by round_num (including teamkills/suicides for clutch alive tracking)
    deaths_by_round: Dict[int, List[Dict[str, Any]]] = defaultdict(list)
    for k in kills:
        rnum = k.get("round_num")
        if rnum is None or int(rnum) <= 0:
            assigned = _assign_round_for_tick(int(k.get("tick", 0)), sorted_rounds)
            rnum = int(assigned.get("round_num", 1)) if assigned else 1
        else:
            rnum = int(rnum)
        deaths_by_round[rnum].append(k)

    highlights: List[Dict[str, Any]] = []
    player_feats: Dict[str, Dict[str, int]] = defaultdict(
        lambda: {"multi_3k": 0, "multi_4k": 0, "multi_5k": 0, "clutches": 0}
    )

    for rnum in sorted(deaths_by_round.keys()):
        round_deaths = sorted(deaths_by_round[rnum], key=lambda x: int(x.get("tick", 0)))
        rinfo = rounds_by_num.get(rnum, {"round_num": rnum, "start_tick": 0, "end_tick": 0, "winner": ""})

        # Determine round-local rosters (avoid halftime side swap pollution)
        round_rosters: Dict[str, Set[str]] = {"CT": set(), "T": set()}
        if match_rosters:
            round_rosters["CT"].update(match_rosters.get("CT", set()))
            round_rosters["T"].update(match_rosters.get("T", set()))

        clutches_in_round = _detect_round_clutches(rinfo, round_deaths, round_rosters)

        # Group valid enemy kills by attacker
        kills_by_player: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
        player_names: Dict[str, str] = {}
        player_steamids: Dict[str, str] = {}

        for d in round_deaths:
            attacker = str(d.get("attacker") or "").strip()
            attacker_sid = str(d.get("attacker_steamid") or "").strip()
            victim = str(d.get("victim") or "").strip()
            victim_sid = str(d.get("victim_steamid") or "").strip()
            at = normalize_team(d.get("attacker_team"))
            vt = normalize_team(d.get("victim_team"))

            if not attacker and not attacker_sid:
                continue
            # Ignore suicide or teamkill
            if (attacker_sid and victim_sid and attacker_sid == victim_sid) or (attacker and victim and attacker == victim):
                continue
            if at and vt and at == vt:
                continue

            pkey = attacker_sid or attacker
            player_names[pkey] = attacker or attacker_sid
            player_steamids[pkey] = attacker_sid
            kills_by_player[pkey].append(d)

        # Evaluate each player who got kills (or clutched) in this round
        candidate_players = set(kills_by_player.keys()) | set(clutches_in_round.keys())
        for pkey in sorted(candidate_players):
            pkills = kills_by_player.get(pkey, [])
            if not pkills:
                continue

            k_count = len(pkills)
            clutch_vs = clutches_in_round.get(pkey, 0)

            # Update player scoreboard multi-kill & clutch stats
            if k_count >= 5:
                player_feats[pkey]["multi_5k"] += 1
            elif k_count == 4:
                player_feats[pkey]["multi_4k"] += 1
            elif k_count == 3:
                player_feats[pkey]["multi_3k"] += 1
            if clutch_vs >= 2:
                player_feats[pkey]["clutches"] += 1

            # Normalize kill events
            norm_kills: List[Dict[str, Any]] = []
            weapon_counter: Counter[str] = Counter()
            hs_count = 0
            has_noscope = False
            has_wallbang = False
            has_thrusmoke = False
            has_blind = False
            has_airshot = False
            has_knife = False
            has_zeus = False

            for k in pkills:
                raw_w = k.get("weapon") or ""
                w_disp = normalize_weapon(raw_w)
                weapon_counter[w_disp] += 1

                is_hs = _bool_flag(k, "headshot")
                is_wb = _bool_flag(k, "wallbang", "penetrated")
                is_smoke = _bool_flag(k, "thrusmoke")
                is_ns = _bool_flag(k, "noscope")
                is_blind = _bool_flag(k, "blind", "attackerblind")
                is_air = _bool_flag(k, "airshot", "attackerinair")

                if is_hs:
                    hs_count += 1
                if is_ns:
                    has_noscope = True
                if is_wb:
                    has_wallbang = True
                if is_smoke:
                    has_thrusmoke = True
                if is_blind:
                    has_blind = True
                if is_air:
                    has_airshot = True
                if is_knife_weapon(raw_w):
                    has_knife = True
                if is_zeus_weapon(raw_w):
                    has_zeus = True

                norm_kills.append(
                    {
                        "tick": int(k.get("tick", 0)),
                        "attacker": str(k.get("attacker") or player_names.get(pkey, "")),
                        "victim": str(k.get("victim") or ""),
                        "weapon": w_disp,
                        "headshot": is_hs,
                        "wallbang": is_wb,
                        "thrusmoke": is_smoke,
                        "noscope": is_ns,
                        "blind": is_blind,
                        "airshot": is_air,
                        "attacker_team": normalize_team(k.get("attacker_team")),
                        "victim_team": normalize_team(k.get("victim_team")),
                    }
                )

            first_kill_tick = norm_kills[0]["tick"]
            last_kill_tick = norm_kills[-1]["tick"]
            span_sec = (last_kill_tick - first_kill_tick) / float(tickrate)

            # Check rapid multi-kill (<= 4.0 seconds) and collateral (same tick)
            has_rapid = k_count >= 2 and span_sec <= 4.0
            has_collat = any(
                norm_kills[i]["tick"] == norm_kills[i - 1]["tick"]
                for i in range(1, len(norm_kills))
            )

            style_flags = [
                has_noscope,
                has_wallbang,
                has_thrusmoke,
                has_blind,
                has_airshot,
                has_knife,
                has_zeus,
            ]
            has_style = any(style_flags)

            # Decide if this round qualifies as a fragmovie highlight
            qualifies = (
                k_count >= 3
                or clutch_vs >= 2
                or has_style
                or has_collat
                or (k_count == 2 and span_sec <= 2.0 and hs_count == 2)
            )
            if not qualifies:
                continue

            # Compute Hype Score
            multi_score = 0
            if k_count >= 5:
                multi_score = 98
            elif k_count == 4:
                multi_score = 88
            elif k_count == 3:
                multi_score = 75

            clutch_score = CLUTCH_BASE_SCORES.get(clutch_vs, 0) if clutch_vs >= 2 else 0

            style_score = 0
            if has_airshot:
                style_score = max(style_score, 74)
            if has_noscope or has_blind or has_knife or has_zeus:
                style_score = max(style_score, 72)
            if has_thrusmoke:
                style_score = max(style_score, 70)
            if has_wallbang or has_collat:
                style_score = max(style_score, 68)
            if k_count == 2 and has_rapid and style_score == 0:
                style_score = 66

            score = max(multi_score, clutch_score, style_score)

            # Bonus points for combined brilliance
            style_count = sum(1 for f in style_flags if f)
            if multi_score > 0 or clutch_score > 0:
                score += min(6, style_count * 2)
            elif style_count >= 2:
                score += min(8, (style_count - 1) * 4)
            if k_count >= 3 and has_rapid:
                score += 3
            if k_count >= 3 and hs_count == k_count:
                score += 2
            score = min(100, int(score))

            # Canonical category
            if k_count >= 5:
                category = "5K"
            elif clutch_vs >= 2:
                category = "CLUTCH"
            elif k_count == 4:
                category = "4K"
            elif k_count == 3:
                category = "3K"
            else:
                category = "STYLE"

            # Build concise Chinese tags & title
            tags: List[str] = []
            if k_count >= 5:
                tags.append("五杀 ACE")
            elif k_count == 4:
                tags.append("四杀")
            elif k_count == 3:
                tags.append("三杀")

            if clutch_vs >= 2:
                tags.append(f"1v{clutch_vs} 残局")
            if has_noscope:
                tags.append("盲狙")
            if has_thrusmoke:
                tags.append("穿烟")
            if has_wallbang:
                tags.append("穿墙")
            if has_blind:
                tags.append("致盲")
            if has_airshot:
                tags.append("空中击杀")
            if has_knife:
                tags.append("刀杀")
            if has_zeus:
                tags.append("电击枪")
            if has_collat:
                tags.append("一穿二")
            elif k_count >= 3 and has_rapid:
                tags.append("瞬杀")
            if k_count >= 3 and hs_count == k_count:
                tags.append("全爆头")

            weapons = [w for w, _ in weapon_counter.most_common()]
            primary_weapon = weapons[0] if weapons else "Unknown"

            # Title generation
            if k_count >= 5:
                lead = "五杀 ACE"
            elif clutch_vs >= 2:
                lead = f"1v{clutch_vs} 残局"
            elif k_count == 4:
                lead = "四杀 4K"
            elif k_count == 3:
                lead = "三杀 3K"
            else:
                style_parts: List[str] = []
                if has_noscope:
                    style_parts.append("盲狙")
                if has_thrusmoke:
                    style_parts.append("穿烟")
                if has_wallbang:
                    style_parts.append("穿墙")
                if has_blind:
                    style_parts.append("致盲")
                if has_airshot:
                    style_parts.append("空中击杀")
                if has_knife:
                    style_parts.append("刀杀")
                if has_zeus:
                    style_parts.append("电击枪")
                if has_collat and not style_parts:
                    style_parts.append("一穿二")
                lead = "".join(style_parts[:2]) if style_parts else "瞬杀双杀"

            title = f"{lead} · {primary_weapon}"

            # Pre-roll / post-roll tick window
            r_start = int(rinfo.get("start_tick") or 0)
            r_end = int(rinfo.get("end_tick") or 0)
            pre_ticks = int(4.0 * tickrate)
            post_ticks = int(2.5 * tickrate)

            start_tick = max(r_start, max(0, first_kill_tick - pre_ticks))
            raw_end = last_kill_tick + post_ticks
            end_tick = min(r_end, raw_end) if r_end > last_kill_tick else raw_end
            if end_tick <= start_tick:
                end_tick = start_tick + tickrate

            duration_sec = round((end_tick - start_tick) / float(tickrate), 2)

            highlights.append(
                {
                    "id": len(highlights) + 1,
                    "demo_id": demo_id,
                    "demo_filename": demo_filename,
                    "demo_path": demo_path,
                    "map_name": map_name,
                    "round_num": rnum,
                    "player_steamid": player_steamids.get(pkey, ""),
                    "player_name": player_names.get(pkey, pkey),
                    "title": title,
                    "category": category,
                    "tags": tags,
                    "weapons": weapons,
                    "kill_count": k_count,
                    "hs_count": hs_count,
                    "score": score,
                    "start_tick": start_tick,
                    "end_tick": end_tick,
                    "first_kill_tick": first_kill_tick,
                    "last_kill_tick": last_kill_tick,
                    "duration_sec": duration_sec,
                    "kills": norm_kills,
                }
            )

    highlights.sort(key=lambda h: (-h["score"], -h["kill_count"], h["round_num"], h["start_tick"]))
    return highlights, dict(player_feats)
