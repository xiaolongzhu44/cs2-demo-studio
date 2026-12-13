"""Comprehensive QA test suite for CS2 集锦 Demo 查看器 (FragClip Studio).

Covers:
1. Synthetic PBDEMS2 (Source 2) & HL2DEMO (Source 1) demo header parsing
2. Disk scanner (.dem & .demo discovery, ignored system/noisy directories, background jobs & cancel)
3. Highlight detection engine (5K ACE, 4K, 3K, 1v3 clutch, style kills, pre/post-roll ticks)
4. SQLite DB persistence & cache invalidation on mtime/size changes
5. Fragmovie Clip Queue CRUD & reorder
6. Exporters (.cfg standard & HLAE mode, CMX3600 .edl, .csv, .json)
7. FastAPI REST endpoints end-to-end via TestClient
"""

from __future__ import annotations

import json
import os
import struct
import time
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient


# ---------------------------------------------------------------------------
# Synthetic binary demo builders (Source 2 PBDEMS2 & Source 1 HL2DEMO)
# ---------------------------------------------------------------------------


def _encode_varint(value: int) -> bytes:
    """Encode an unsigned integer as protobuf base-128 varint."""
    out = bytearray()
    while True:
        byte = value & 0x7F
        value >>= 7
        if value:
            out.append(byte | 0x80)
        else:
            out.append(byte)
            break
    return bytes(out)


def _encode_proto_string(field_number: int, text: str) -> bytes:
    raw = text.encode("utf-8")
    tag = (field_number << 3) | 2  # wire type 2 = length-delimited
    return _encode_varint(tag) + _encode_varint(len(raw)) + raw


def _encode_proto_varint_field(field_number: int, val: int) -> bytes:
    tag = (field_number << 3) | 0  # wire type 0 = varint
    return _encode_varint(tag) + _encode_varint(val)


def build_synthetic_source2_demo(
    map_name: str = "de_mirage",
    server_name: str = "Valve CS2 Asia Server",
    client_name: str = "s1mple",
    game_directory: str = "csgo",
) -> bytes:
    """Build a valid minimal Source 2 (CS2) PBDEMS2 demo header binary."""
    payload = b"".join(
        [
            _encode_proto_string(1, "PBDEMS2"),
            _encode_proto_varint_field(2, 13999),
            _encode_proto_string(3, server_name),
            _encode_proto_string(4, client_name),
            _encode_proto_string(5, map_name),
            _encode_proto_string(6, game_directory),
        ]
    )
    frame = _encode_varint(1) + _encode_varint(0) + _encode_varint(len(payload)) + payload
    header = b"PBDEMS2\x00" + struct.pack("<II", 0, 0)
    return header + frame + b"\x00" * 64


def build_synthetic_source1_demo(
    map_name: str = "de_inferno",
    server_name: str = "CSGO Matchmaking Server",
    client_name: str = "NiKo",
    game_directory: str = "csgo",
    playback_time: float = 2400.0,
    playback_ticks: int = 153600,
    playback_frames: int = 153600,
) -> bytes:
    """Build a valid minimal Source 1 (CS:GO) HL2DEMO binary header (1072 bytes)."""

    def pad260(s: str) -> bytes:
        b = s.encode("utf-8")[:259]
        return b + b"\x00" * (260 - len(b))

    return b"".join(
        [
            b"HL2DEMO\x00",
            struct.pack("<ii", 4, 13875),
            pad260(server_name),
            pad260(client_name),
            pad260(map_name),
            pad260(game_directory),
            struct.pack("<fiii", playback_time, playback_ticks, playback_frames, 0),
        ]
    )


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------


@pytest.fixture()
def isolated_db_path(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """Isolate SQLite DB per test using CS2_STUDIO_DB env var."""
    db_file = tmp_path / "test_studio.db"
    monkeypatch.setenv("CS2_STUDIO_DB", str(db_file))
    return db_file


@pytest.fixture()
def demo_tree(tmp_path: Path) -> Path:
    """Create a nested temp folder with .dem, .demo, ignored dirs, and corrupt files."""
    root = tmp_path / "demos_root"
    (root / "replays" / "match1").mkdir(parents=True)
    (root / "replays" / "match2").mkdir(parents=True)
    (root / "node_modules" / "pkg").mkdir(parents=True)
    (root / ".git" / "objects").mkdir(parents=True)
    (root / "Windows" / "System32").mkdir(parents=True)
    (root / "$Recycle.Bin" / "S-1-5").mkdir(parents=True)

    # Valid CS2 Source 2 .dem
    (root / "replays" / "match1" / "mirage_ace.dem").write_bytes(
        build_synthetic_source2_demo(
            map_name="de_mirage",
            server_name="Valve CS2 Singapore",
            client_name="donk",
        )
    )
    # Valid CS2 Source 2 .demo extension
    (root / "replays" / "match2" / "anubis_clutch.demo").write_bytes(
        build_synthetic_source2_demo(
            map_name="de_anubis",
            server_name="FACEIT Matchroom #99",
            client_name="m0NESY",
        )
    )
    # Valid CS:GO Source 1 .dem
    (root / "replays" / "match2" / "legacy_inferno.dem").write_bytes(
        build_synthetic_source1_demo(
            map_name="de_inferno",
            server_name="CSGO Official",
            client_name="ZywOo",
        )
    )
    # Corrupt .dem file (must not crash scanner)
    (root / "replays" / "corrupt.dem").write_bytes(b"NOT_A_DEMO_FILE_12345")
    # Non-demo file (must be ignored)
    (root / "replays" / "notes.txt").write_text("not a demo", encoding="utf-8")

    # Files inside ignored directories (must be skipped when skip_system_dirs=True)
    (root / "node_modules" / "pkg" / "ignored_nm.dem").write_bytes(
        build_synthetic_source2_demo(map_name="de_dust2")
    )
    (root / ".git" / "objects" / "ignored_git.demo").write_bytes(
        build_synthetic_source2_demo(map_name="de_nuke")
    )
    (root / "Windows" / "System32" / "ignored_win.dem").write_bytes(
        build_synthetic_source2_demo(map_name="de_overpass")
    )
    (root / "$Recycle.Bin" / "S-1-5" / "ignored_bin.dem").write_bytes(
        build_synthetic_source2_demo(map_name="de_vertigo")
    )

    return root


@pytest.fixture()
def client(isolated_db_path: Path):
    """Return a FastAPI TestClient wired to an isolated SQLite DB."""
    from backend.app import create_app

    app = create_app(db_path=isolated_db_path)
    with TestClient(app) as tc:
        yield tc


# ---------------------------------------------------------------------------
# 1. Scanner & Binary Header Parsing Tests
# ---------------------------------------------------------------------------


def test_peek_demo_header_source2_and_source1(tmp_path: Path):
    from backend.scanner import peek_demo_header

    s2_file = tmp_path / "cs2_match.demo"
    s2_file.write_bytes(
        build_synthetic_source2_demo(
            map_name="de_ancient",
            server_name="Perfect World CS2",
            client_name="ropz",
        )
    )
    s2 = peek_demo_header(str(s2_file))
    assert s2["engine"] == "source2"
    assert s2["map_name"] == "de_ancient"
    assert s2["server_name"] == "Perfect World CS2"
    assert s2["client_name"] == "ropz"

    s1_file = tmp_path / "csgo_legacy.dem"
    s1_file.write_bytes(
        build_synthetic_source1_demo(
            map_name="de_train",
            server_name="Valve CSGO EU",
            client_name="kennyS",
            playback_time=1800.0,
            playback_ticks=115200,
        )
    )
    s1 = peek_demo_header(str(s1_file))
    assert s1["engine"] == "source1"
    assert s1["map_name"] == "de_train"
    assert s1["server_name"] == "Valve CSGO EU"
    assert s1["client_name"] == "kennyS"
    assert s1["duration_sec"] == 1800.0
    assert s1["total_ticks"] == 115200

    corrupt_file = tmp_path / "broken.dem"
    corrupt_file.write_bytes(b"BAD")
    bad = peek_demo_header(str(corrupt_file))
    assert bad["engine"] == "unknown"


def test_scanner_finds_dem_and_demo_skips_ignored_and_filters_api(
    client: TestClient, demo_tree: Path
):
    resp = client.post(
        "/api/scan/start",
        json={
            "paths": [str(demo_tree)],
            "extensions": [".dem", ".demo"],
            "skip_system_dirs": True,
        },
    )
    assert resp.status_code == 200
    job_id = resp.json()["job_id"]
    assert job_id

    deadline = time.time() + 15
    status_data: dict[str, Any] = {}
    while time.time() < deadline:
        st = client.get(f"/api/scan/status/{job_id}")
        assert st.status_code == 200
        status_data = st.json()
        if status_data["status"] in ("completed", "error", "cancelled"):
            break
        time.sleep(0.05)

    assert status_data["status"] == "completed", status_data
    assert status_data["found_count"] == 4
    assert status_data["scanned_dirs"] >= 3

    demos_resp = client.get("/api/demos")
    assert demos_resp.status_code == 200
    demos = demos_resp.json()["demos"]
    by_name = {d["filename"]: d for d in demos}

    assert set(by_name.keys()) == {
        "mirage_ace.dem",
        "anubis_clutch.demo",
        "legacy_inferno.dem",
        "corrupt.dem",
    }
    for skipped in ("ignored_nm.dem", "ignored_git.demo", "ignored_win.dem", "ignored_bin.dem"):
        assert skipped not in by_name

    # Source 2 .dem
    mirage = by_name["mirage_ace.dem"]
    assert mirage["ext"] == ".dem"
    assert mirage["engine"] == "source2"
    assert mirage["map_name"] == "de_mirage"
    assert "Singapore" in mirage["server_name"]
    assert mirage["client_name"] == "donk"

    # Source 2 .demo
    anubis = by_name["anubis_clutch.demo"]
    assert anubis["ext"] == ".demo"
    assert anubis["engine"] == "source2"
    assert anubis["map_name"] == "de_anubis"
    assert "FACEIT" in anubis["server_name"]
    assert anubis["client_name"] == "m0NESY"

    # Source 1 .dem
    legacy = by_name["legacy_inferno.dem"]
    assert legacy["engine"] == "source1"
    assert legacy["map_name"] == "de_inferno"

    # API filters: ?ext=.demo, ?map=de_mirage, ?q=anubis, ?only_parsed=true
    assert [d["filename"] for d in client.get("/api/demos", params={"ext": ".demo"}).json()["demos"]] == [
        "anubis_clutch.demo"
    ]
    assert [d["filename"] for d in client.get("/api/demos", params={"map": "de_mirage"}).json()["demos"]] == [
        "mirage_ace.dem"
    ]
    assert [d["filename"] for d in client.get("/api/demos", params={"q": "anubis"}).json()["demos"]] == [
        "anubis_clutch.demo"
    ]
    assert client.get("/api/demos", params={"only_parsed": True}).json()["demos"] == []

    # Cancel endpoint on existing job
    cancel_resp = client.post(f"/api/scan/cancel/{job_id}")
    assert cancel_resp.status_code == 200
    assert cancel_resp.json()["ok"] is True

    # Delete a demo record
    del_resp = client.delete(f"/api/demos/{by_name['corrupt.dem']['id']}")
    assert del_resp.status_code == 200
    assert del_resp.json()["ok"] is True
    assert len(client.get("/api/demos").json()["demos"]) == 3


def test_parse_source1_and_corrupt_return_chinese_errors(
    client: TestClient, demo_tree: Path
):
    job_id = client.post(
        "/api/scan/start",
        json={"paths": [str(demo_tree)], "extensions": [".dem", ".demo"], "skip_system_dirs": True},
    ).json()["job_id"]
    for _ in range(100):
        if client.get(f"/api/scan/status/{job_id}").json()["status"] == "completed":
            break
        time.sleep(0.05)

    demos = {d["filename"]: d for d in client.get("/api/demos").json()["demos"]}

    for fname in ("legacy_inferno.dem", "corrupt.dem"):
        did = demos[fname]["id"]
        r = client.post(f"/api/demos/{did}/parse")
        assert r.status_code == 400, f"Expected 400 for {fname}, got {r.status_code}: {r.text}"
        detail = r.json()["detail"]
        assert any("\u4e00" <= ch <= "\u9fff" for ch in detail), f"Expected Chinese error, got: {detail}"


# ---------------------------------------------------------------------------
# 2. Highlight Detection Engine Tests
# ---------------------------------------------------------------------------


def _make_kill(
    round_num: int,
    tick: int,
    attacker: str,
    attacker_sid: str,
    attacker_team: str,
    victim: str,
    victim_sid: str,
    victim_team: str,
    weapon: str = "ak47",
    *,
    headshot: bool = False,
    noscope: bool = False,
    wallbang: bool = False,
    thrusmoke: bool = False,
    blind: bool = False,
    airshot: bool = False,
) -> dict[str, Any]:
    return {
        "round_num": round_num,
        "tick": tick,
        "attacker": attacker,
        "attacker_steamid": attacker_sid,
        "attacker_team": attacker_team,
        "victim": victim,
        "victim_steamid": victim_sid,
        "victim_team": victim_team,
        "weapon": weapon,
        "headshot": headshot,
        "noscope": noscope,
        "wallbang": wallbang,
        "thrusmoke": thrusmoke,
        "blind": blind,
        "airshot": airshot,
    }


def test_highlight_detection_5k_4k_3k_clutch_style_and_ticks():
    from backend.highlights import detect_highlights

    tickrate = 64
    demo_meta = {
        "id": 42,
        "filename": "mirage_highlights.dem",
        "path": r"C:\demos\mirage_highlights.dem",
        "map_name": "de_mirage",
    }
    ct_roster = ["s_donk", "s_ct1", "s_ct2", "s_ct3", "s_ct4"]
    t_roster = ["s_monesy", "s_t1", "s_t2", "s_t3", "s_t4"]
    rounds = [
        {"round_num": 1, "start_tick": 1000, "freeze_end_tick": 1640, "end_tick": 6000, "winner": "CT", "ct_players": ct_roster, "t_players": ["s_t1", "s_t2", "s_t3", "s_t4", "s_t5"]},
        {"round_num": 2, "start_tick": 7000, "freeze_end_tick": 7640, "end_tick": 12000, "winner": "T", "ct_players": ct_roster, "t_players": t_roster},
        {"round_num": 3, "start_tick": 13000, "freeze_end_tick": 13640, "end_tick": 20000, "winner": "CT", "ct_players": ["s_zywoo", "s_cta", "s_ctb", "s_ctc", "s_ctd"], "t_players": ["s_t1", "s_t2", "s_t3", "s_t4", "s_t5"]},
        {"round_num": 4, "start_tick": 21000, "freeze_end_tick": 21640, "end_tick": 26000, "winner": "T", "ct_players": ct_roster, "t_players": ["s_niko", "s_t1", "s_t2", "s_t3", "s_t4"]},
        {"round_num": 5, "start_tick": 27000, "freeze_end_tick": 27640, "end_tick": 32000, "winner": "CT", "ct_players": ["s_s1mple", "s_ropz", "s_ct2", "s_ct3", "s_ct4"], "t_players": ["s_t1", "s_t2", "s_t3", "s_t4", "s_t5"]},
    ]

    kills = [
        # Round 1: donk 5K ACE with AWP (noscope + wallbang + thrusmoke)
        _make_kill(1, 2000, "donk", "s_donk", "CT", "t1", "s_t1", "T", "awp", headshot=True, noscope=True),
        _make_kill(1, 2120, "donk", "s_donk", "CT", "t2", "s_t2", "T", "awp", wallbang=True, thrusmoke=True),
        _make_kill(1, 2250, "donk", "s_donk", "CT", "t3", "s_t3", "T", "awp"),
        _make_kill(1, 2400, "donk", "s_donk", "CT", "t4", "s_t4", "T", "awp", headshot=True),
        _make_kill(1, 2600, "donk", "s_donk", "CT", "t5", "s_t5", "T", "awp"),
        # Round 2: m0NESY 4K with AK-47 (rapid <=4s, blind + airshot)
        _make_kill(2, 8000, "m0NESY", "s_monesy", "T", "ct1", "s_ct1", "CT", "ak47", headshot=True, blind=True),
        _make_kill(2, 8050, "m0NESY", "s_monesy", "T", "ct2", "s_ct2", "CT", "ak47", headshot=True, airshot=True),
        _make_kill(2, 8100, "m0NESY", "s_monesy", "T", "ct3", "s_ct3", "CT", "ak47", headshot=True),
        _make_kill(2, 8140, "m0NESY", "s_monesy", "T", "ct4", "s_ct4", "CT", "ak47", headshot=True),
        # Round 3: 4 CT teammates die (2 T players also die), leaving ZywOo in 1v3 clutch
        _make_kill(3, 14000, "t1", "s_t1", "T", "ct_a", "s_cta", "CT", "ak47"),
        _make_kill(3, 14100, "ct_b", "s_ctb", "CT", "t4", "s_t4", "T", "m4a1"),
        _make_kill(3, 14200, "ct_c", "s_ctc", "CT", "t5", "s_t5", "T", "m4a1"),
        _make_kill(3, 14300, "t2", "s_t2", "T", "ct_b", "s_ctb", "CT", "ak47"),
        _make_kill(3, 14400, "t3", "s_t3", "T", "ct_c", "s_ctc", "CT", "ak47"),
        _make_kill(3, 14500, "t1", "s_t1", "T", "ct_d", "s_ctd", "CT", "ak47"),
        _make_kill(3, 15000, "ZywOo", "s_zywoo", "CT", "t1", "s_t1", "T", "deagle", headshot=True),
        _make_kill(3, 15250, "ZywOo", "s_zywoo", "CT", "t2", "s_t2", "T", "deagle", headshot=True),
        _make_kill(3, 15600, "ZywOo", "s_zywoo", "CT", "t3", "s_t3", "T", "deagle", headshot=True),
        # Round 4: NiKo clean 3K (non-clutch)
        _make_kill(4, 22000, "NiKo", "s_niko", "T", "ct1", "s_ct1", "CT", "deagle", headshot=True),
        _make_kill(4, 22400, "NiKo", "s_niko", "T", "ct2", "s_ct2", "CT", "deagle", headshot=True),
        _make_kill(4, 22900, "NiKo", "s_niko", "T", "ct3", "s_ct3", "CT", "deagle", headshot=True),
        # Round 5: s1mple single-kill style highlight (noscope + thrusmoke + airshot) + ropz knife kill
        _make_kill(
            5, 28000, "s1mple", "s_s1mple", "CT", "t1", "s_t1", "T", "awp",
            noscope=True, thrusmoke=True, airshot=True,
        ),
        _make_kill(5, 28500, "ropz", "s_ropz", "CT", "t2", "s_t2", "T", "weapon_knife_karambit"),
    ]

    highlights, player_feats = detect_highlights(demo_meta, rounds, kills, tickrate=tickrate)

    by_player = {h["player_name"]: h for h in highlights}
    assert {"donk", "m0NESY", "ZywOo", "NiKo", "s1mple", "ropz"}.issubset(by_player.keys())

    # 1. 5K ACE (score >= 98, tags include 五杀 ACE, 盲狙, 穿烟, 穿墙, pre/post roll exact)
    ace = by_player["donk"]
    assert ace["category"] == "5K"
    assert ace["kill_count"] == 5
    assert ace["score"] >= 98
    assert "五杀 ACE" in ace["tags"]
    assert {"盲狙", "穿烟", "穿墙"}.issubset(set(ace["tags"]))
    assert ace["start_tick"] == max(1000, 2000 - 4 * tickrate)
    assert ace["end_tick"] == min(6000, 2600 + int(2.5 * tickrate))
    assert player_feats["s_donk"]["multi_5k"] == 1

    # 2. 4K (score >= 88, tags include 四杀, 致盲, 空中击杀, 瞬杀, 全爆头)
    quad = by_player["m0NESY"]
    assert quad["category"] == "4K"
    assert quad["kill_count"] == 4
    assert quad["score"] >= 88
    assert {"四杀", "致盲", "空中击杀", "瞬杀", "全爆头"}.issubset(set(quad["tags"]))
    assert quad["start_tick"] == max(7000, 8000 - 4 * tickrate)
    assert quad["end_tick"] == min(12000, 8140 + int(2.5 * tickrate))
    assert player_feats["s_monesy"]["multi_4k"] == 1

    # 3. 1v3 Clutch (category CLUTCH, score >= 85)
    clutch = by_player["ZywOo"]
    assert clutch["category"] == "CLUTCH"
    assert clutch["kill_count"] == 3
    assert clutch["score"] >= 85
    assert "1v3 残局" in clutch["tags"]
    assert player_feats["s_zywoo"]["clutches"] == 1

    # 4. 3K (category 3K, score >= 75)
    triple = by_player["NiKo"]
    assert triple["category"] == "3K"
    assert triple["kill_count"] == 3
    assert triple["score"] >= 75
    assert player_feats["s_niko"]["multi_3k"] == 1

    # 5. Style kills (noscope + thrusmoke + airshot, and knife kill)
    style = by_player["s1mple"]
    assert style["category"] == "STYLE"
    assert {"盲狙", "穿烟", "空中击杀"}.issubset(set(style["tags"]))
    assert style["score"] >= 74

    knife = by_player["ropz"]
    assert knife["category"] == "STYLE"
    assert "刀杀" in knife["tags"]

    # 6. Pre-roll clamping to round_start when kill happens <4s after round start
    short_round = [{"round_num": 1, "start_tick": 1950, "end_tick": 2050, "winner": "CT"}]
    short_kills = [
        _make_kill(1, 2000, "donk", "s_donk", "CT", "t1", "s_t1", "T", "awp", noscope=True),
    ]
    clamped_hl, _ = detect_highlights(demo_meta, short_round, short_kills, tickrate=64)
    assert clamped_hl[0]["start_tick"] == 1950
    assert clamped_hl[0]["end_tick"] == 2050


# ---------------------------------------------------------------------------
# 3. SQLite DB Persistence & Cache Invalidation Tests
# ---------------------------------------------------------------------------


def test_sqlite_persistence_and_cache_invalidation(tmp_path: Path):
    from backend.db import StudioDB

    db_path = tmp_path / "cache_test.db"
    demo_file = tmp_path / "cache_match.dem"
    demo_file.write_bytes(build_synthetic_source2_demo(map_name="de_mirage"))
    st1 = os.stat(demo_file)

    db = StudioDB(db_path=db_path)
    demo = db.upsert_scanned_demo(
        {
            "path": str(demo_file),
            "filename": demo_file.name,
            "ext": ".dem",
            "size_bytes": st1.st_size,
            "mtime": st1.st_mtime,
            "engine": "source2",
            "map_name": "de_mirage",
        }
    )
    demo_id = demo["id"]
    assert demo["parsed"] is False
    assert db.is_cache_valid(demo_id) is False

    # Save parsed data + highlights
    db.save_parsed_demo(
        demo_id=demo_id,
        summary_updates={"map_name": "de_mirage", "score_ct": 13, "score_t": 9, "tickrate": 64},
        players=[{"steamid": "1", "name": "donk", "team": "CT", "kills": 28, "deaths": 12}],
        rounds=[{"round_num": 1, "start_tick": 100, "end_tick": 2000, "winner": "CT"}],
        highlights=[
            {
                "demo_filename": demo_file.name,
                "demo_path": str(demo_file),
                "map_name": "de_mirage",
                "round_num": 5,
                "player_steamid": "1",
                "player_name": "donk",
                "title": "五杀 ACE · AWP",
                "category": "5K",
                "tags": ["五杀 ACE"],
                "weapons": ["AWP"],
                "kill_count": 5,
                "hs_count": 3,
                "score": 98,
                "start_tick": 1000,
                "end_tick": 1800,
                "first_kill_tick": 1256,
                "last_kill_tick": 1640,
                "duration_sec": 12.5,
                "kills": [],
            }
        ],
        file_mtime=st1.st_mtime,
        file_size=st1.st_size,
    )

    # Re-open DB from disk to verify persistence
    db2 = StudioDB(db_path=db_path)
    assert db2.is_cache_valid(demo_id) is True
    state = db2.get_demo_cache_state(demo_id)
    assert state is not None
    assert state["demo"]["parsed"] is True
    assert state["demo"]["highlight_count"] == 1
    assert len(state["highlights"]) == 1

    # Modify file size & mtime on disk -> cache MUST invalidate
    demo_file.write_bytes(build_synthetic_source2_demo(map_name="de_mirage") + b"\x01" * 128)
    os.utime(demo_file, (st1.st_atime + 10, st1.st_mtime + 10))
    st2 = os.stat(demo_file)

    assert db2.is_cache_valid(demo_id) is False

    # Re-scanning the changed file invalidates parsed flag & stale highlights
    updated = db2.upsert_scanned_demo(
        {
            "path": str(demo_file),
            "filename": demo_file.name,
            "ext": ".dem",
            "size_bytes": st2.st_size,
            "mtime": st2.st_mtime,
            "engine": "source2",
            "map_name": "de_mirage",
        }
    )
    assert updated["parsed"] is False
    assert updated["highlight_count"] == 0
    assert db2.list_highlights(demo_id=demo_id) == []


# ---------------------------------------------------------------------------
# 4. Health, Drives, Highlights Filtering & System Endpoints
# ---------------------------------------------------------------------------


def test_health_drives_and_launch_cs2(client: TestClient, demo_tree: Path):
    h = client.get("/api/health")
    assert h.status_code == 200
    hd = h.json()
    assert hd["ok"] is True
    assert hd["demoparser2_available"] is True

    dr = client.get("/api/drives")
    assert dr.status_code == 200
    dd = dr.json()
    assert len(dd["drives"]) >= 1
    for key in ("path", "label", "free_gb", "total_gb"):
        assert key in dd["drives"][0]
    assert isinstance(dd["suggested_paths"], list)

    demo_file = demo_tree / "replays" / "match1" / "mirage_ace.dem"
    launch = client.post(
        "/api/system/launch-cs2",
        json={"demo_path": str(demo_file), "start_tick": 12800, "player_name": "donk"},
    )
    assert launch.status_code == 200
    ld = launch.json()
    assert "playdemo" in ld["command"]
    assert "demo_gototick 12800" in ld["command"]
    assert 'spec_player "donk"' in ld["command"]


def test_highlights_hub_filtering_via_api(client: TestClient, demo_tree: Path):
    demo_file = demo_tree / "replays" / "match1" / "mirage_ace.dem"
    st = os.stat(demo_file)
    db = client.app.state.db
    demo = db.upsert_scanned_demo(
        {
            "path": str(demo_file),
            "filename": demo_file.name,
            "ext": ".dem",
            "size_bytes": st.st_size,
            "mtime": st.st_mtime,
            "engine": "source2",
            "map_name": "de_mirage",
        }
    )
    db.save_parsed_demo(
        demo_id=demo["id"],
        summary_updates={"map_name": "de_mirage", "score_ct": 13, "score_t": 7},
        players=[{"steamid": "1", "name": "donk", "team": "CT", "kills": 30, "deaths": 10}],
        rounds=[{"round_num": 1, "start_tick": 100, "end_tick": 2000, "winner": "CT"}],
        highlights=[
            {
                "demo_filename": demo_file.name,
                "demo_path": str(demo_file),
                "map_name": "de_mirage",
                "round_num": 5,
                "player_steamid": "1",
                "player_name": "donk",
                "title": "五杀 ACE · AWP",
                "category": "5K",
                "tags": ["五杀 ACE", "盲狙"],
                "weapons": ["AWP"],
                "kill_count": 5,
                "hs_count": 2,
                "score": 98,
                "start_tick": 1000,
                "end_tick": 1800,
                "first_kill_tick": 1256,
                "last_kill_tick": 1640,
                "duration_sec": 12.5,
                "kills": [],
            },
            {
                "demo_filename": demo_file.name,
                "demo_path": str(demo_file),
                "map_name": "de_mirage",
                "round_num": 9,
                "player_steamid": "2",
                "player_name": "ZywOo",
                "title": "1v3 残局 · Desert Eagle",
                "category": "CLUTCH",
                "tags": ["1v3 残局"],
                "weapons": ["Desert Eagle"],
                "kill_count": 3,
                "hs_count": 3,
                "score": 87,
                "start_tick": 5000,
                "end_tick": 6200,
                "first_kill_tick": 5256,
                "last_kill_tick": 6040,
                "duration_sec": 18.75,
                "kills": [],
            },
        ],
        file_mtime=st.st_mtime,
        file_size=st.st_size,
    )

    # Check GET /api/demos/{id}
    detail = client.get(f"/api/demos/{demo['id']}").json()
    assert detail["demo"]["parsed"] is True
    assert len(detail["highlights"]) == 2

    # Check GET /api/highlights filters
    all_hl = client.get("/api/highlights").json()["highlights"]
    assert len(all_hl) == 2
    assert len(client.get("/api/highlights", params={"player": "donk"}).json()["highlights"]) == 1
    assert len(client.get("/api/highlights", params={"category": "5K/ACE"}).json()["highlights"]) == 1
    assert len(client.get("/api/highlights", params={"category": "CLUTCH"}).json()["highlights"]) == 1
    assert len(client.get("/api/highlights", params={"weapon": "AWP"}).json()["highlights"]) == 1
    assert len(client.get("/api/highlights", params={"min_score": 95}).json()["highlights"]) == 1
    assert len(client.get("/api/highlights", params={"map": "de_mirage"}).json()["highlights"]) == 2

    # Regression: POST /api/clips with only highlight_id must preserve highlight metadata
    ace_hl = next(h for h in all_hl if h["player_name"] == "donk")
    clip_from_hl = client.post(
        "/api/clips", json={"highlight_id": ace_hl["id"], "note": "从高光一键加入"}
    )
    assert clip_from_hl.status_code == 200
    cdata = clip_from_hl.json()
    assert cdata["title"] == "五杀 ACE · AWP"
    assert cdata["round_num"] == 5
    assert cdata["category"] == "5K"
    assert cdata["score"] == 98
    assert cdata["kill_count"] == 5
    assert cdata["hs_count"] == 2
    assert cdata["start_tick"] == 1000
    assert cdata["end_tick"] == 1800


# ---------------------------------------------------------------------------
# 5. Clip Queue CRUD, Reorder & Exporters (.cfg / HLAE / EDL / CSV / JSON)
# ---------------------------------------------------------------------------


def test_clip_queue_crud_reorder_and_exporters(client: TestClient, demo_tree: Path):
    demo_path = str(demo_tree / "replays" / "match1" / "mirage_ace.dem")

    clip_payload_1 = {
        "demo_id": 1,
        "demo_filename": "mirage_ace.dem",
        "demo_path": demo_path,
        "map_name": "de_mirage",
        "round_num": 5,
        "player_steamid": "76561198000000001",
        "player_name": "donk",
        "title": "五杀 ACE · AWP",
        "category": "5K",
        "tags": ["五杀 ACE", "盲狙"],
        "weapons": ["AWP"],
        "kill_count": 5,
        "hs_count": 2,
        "score": 98,
        "start_tick": 10000,
        "end_tick": 11200,
        "first_kill_tick": 10256,
        "last_kill_tick": 11040,
        "duration_sec": 18.75,
        "kills": [],
        "pre_roll_sec": 4.0,
        "post_roll_sec": 2.5,
        "note": "开场高能片段",
    }
    clip_payload_2 = {
        **clip_payload_1,
        "round_num": 12,
        "player_name": "m0NESY",
        "title": "1v3 残局 · Desert Eagle",
        "category": "CLUTCH",
        "tags": ["1v3 残局"],
        "weapons": ["Desert Eagle"],
        "kill_count": 3,
        "score": 89,
        "start_tick": 24000,
        "end_tick": 25200,
        "first_kill_tick": 24256,
        "last_kill_tick": 25040,
        "note": "结尾高光",
    }

    r1 = client.post("/api/clips", json=clip_payload_1)
    assert r1.status_code == 200, r1.text
    cid1 = r1.json()["clip_id"]

    r2 = client.post("/api/clips", json=clip_payload_2)
    assert r2.status_code == 200, r2.text
    cid2 = r2.json()["clip_id"]

    assert len(client.get("/api/clips").json()["clips"]) == 2

    # Patch clip 1 (update pre_roll_sec, post_roll_sec, note)
    rp = client.patch(
        f"/api/clips/{cid1}",
        json={"pre_roll_sec": 5.0, "post_roll_sec": 3.5, "note": "慢动作镜头"},
    )
    assert rp.status_code == 200, rp.text
    patched = rp.json()
    assert patched["pre_roll_sec"] == 5.0
    assert patched["post_roll_sec"] == 3.5
    assert patched["note"] == "慢动作镜头"
    assert patched["custom_start_tick"] == 10256 - int(5.0 * 64)
    assert patched["custom_end_tick"] == 11040 + int(3.5 * 64)

    # Reorder clips: [cid2, cid1]
    ro = client.post("/api/clips/reorder", json={"clip_ids": [cid2, cid1]})
    assert ro.status_code == 200, ro.text
    ordered_ids = [c["clip_id"] for c in client.get("/api/clips").json()["clips"]]
    assert ordered_ids == [cid2, cid1]

    # Export standard CS2 .cfg
    cfg_std = client.post(
        "/api/export/cfg",
        json={
            "clip_ids": [cid2, cid1],
            "hide_hud": True,
            "xray": False,
            "hlae_mode": False,
            "fps": 120,
        },
    )
    assert cfg_std.status_code == 200, cfg_std.text
    cfg_data = cfg_std.json()
    assert cfg_data["filename"].endswith(".cfg")
    content = cfg_data["content"]
    assert "playdemo" in content
    assert "demo_gototick" in content
    assert "cl_draw_only_deathnotices 1" in content
    assert "spec_show_xray 0" in content
    assert 'bind "F6"' in content and 'bind "F7"' in content and 'bind "F8"' in content

    # Export HLAE .cfg
    cfg_hlae = client.post(
        "/api/export/cfg",
        json={
            "clip_ids": [cid2, cid1],
            "hide_hud": True,
            "xray": False,
            "hlae_mode": True,
            "fps": 240,
        },
    )
    assert cfg_hlae.status_code == 200, cfg_hlae.text
    hlae_content = cfg_hlae.json()["content"]
    assert "mirv_cmd" in hlae_content
    assert "startmovie" in hlae_content
    assert "host_framerate 240" in hlae_content

    # Export EDL / CSV / JSON
    edl = client.post("/api/export/edl", json={"clip_ids": [cid2, cid1], "format": "edl"})
    assert edl.status_code == 200
    assert edl.json()["filename"].endswith(".edl")
    assert "TITLE: FRAGCLIP STUDIO TIMELINE" in edl.json()["content"]
    assert "001  CS2_001" in edl.json()["content"]

    csv_r = client.post("/api/export/edl", json={"clip_ids": [cid2, cid1], "format": "csv"})
    assert csv_r.status_code == 200
    assert csv_r.json()["filename"].endswith(".csv")
    assert "donk" in csv_r.json()["content"] and "m0NESY" in csv_r.json()["content"]

    json_r = client.post("/api/export/edl", json={"clip_ids": [cid2, cid1], "format": "json"})
    assert json_r.status_code == 200
    assert json_r.json()["filename"].endswith(".json")
    parsed_json = json.loads(json_r.json()["content"])
    assert parsed_json["clip_count"] == 2
    assert len(parsed_json["clips"]) == 2

    # Delete clip 1
    rd = client.delete(f"/api/clips/{cid1}")
    assert rd.status_code == 200
    assert rd.json()["ok"] is True
    assert [c["clip_id"] for c in client.get("/api/clips").json()["clips"]] == [cid2]


# ---------------------------------------------------------------------------
# 6. Real CS2 Demo End-to-End Integration Test (runs if local CS2 demo exists)
# ---------------------------------------------------------------------------


REAL_DEMO_CANDIDATE = Path(
    r"D:\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\99.dem"
)


@pytest.mark.skipif(
    not REAL_DEMO_CANDIDATE.is_file(),
    reason="Local real CS2 demo fixture not present",
)
def test_real_cs2_demo_scan_parse_highlights_and_2d_replay(client: TestClient):
    # Scan single real demo file
    job_id = client.post(
        "/api/scan/start",
        json={"paths": [str(REAL_DEMO_CANDIDATE)], "extensions": [".dem", ".demo"]},
    ).json()["job_id"]
    for _ in range(100):
        st = client.get(f"/api/scan/status/{job_id}").json()
        if st["status"] in ("completed", "error"):
            break
        time.sleep(0.05)

    demos = client.get("/api/demos").json()["demos"]
    assert len(demos) == 1
    demo_id = demos[0]["id"]
    assert demos[0]["engine"] == "source2"
    assert demos[0]["map_name"]

    # Deep parse
    parsed = client.post(f"/api/demos/{demo_id}/parse")
    assert parsed.status_code == 200, parsed.text
    pdata = parsed.json()
    assert pdata["demo"]["parsed"] is True
    assert len(pdata["players"]) >= 2
    assert len(pdata["rounds"]) >= 1
    assert len(pdata["highlights"]) >= 1

    # 2D Radar Replay for first highlight
    hl = pdata["highlights"][0]
    replay = client.get(
        f"/api/demos/{demo_id}/replay",
        params={"start_tick": hl["start_tick"], "end_tick": hl["end_tick"], "step": 16},
    )
    assert replay.status_code == 200, replay.text
    rdata = replay.json()
    assert rdata["map_name"]
    assert len(rdata["frames"]) >= 1
    assert "bounds" in rdata and rdata["bounds"]["max_x"] > rdata["bounds"]["min_x"]


# ---------------------------------------------------------------------------
# 7. Match Review & Coaching Analysis Tests (Unit + Cache + Real Demo API)
# ---------------------------------------------------------------------------


def test_review_unit_helpers():
    from backend.review import (
        classify_counter_strafe,
        classify_movement_mode,
        compute_routing_metrics,
        generate_coaching_feedback,
        segment_bursts,
    )

    # 1. Movement mode classification
    assert classify_movement_mode(220.0, is_airborne=True) == "air"
    assert classify_movement_mode(80.0, duck_amount=0.8) == "crouch"
    assert classify_movement_mode(5.0) == "idle"
    assert classify_movement_mode(115.0, is_walking=True) == "walk"
    assert classify_movement_mode(215.0, is_walking=False) == "run"

    # 2. Counter-strafe classification (weapon-specific thresholds)
    rating, thresh = classify_counter_strafe("AK-47", speed=18.0)
    assert rating == "perfect" and thresh == 73.1
    rating, _ = classify_counter_strafe("AK-47", speed=62.0)
    assert rating == "good"
    rating, _ = classify_counter_strafe("AK-47", speed=145.0)
    assert rating == "bad"
    rating, _ = classify_counter_strafe("AK-47", speed=70.0, crouched=True)
    assert rating == "perfect"
    rating, _ = classify_counter_strafe("AK-47", speed=10.0, airborne=True)
    assert rating == "bad"
    rating, awp_thresh = classify_counter_strafe("AWP", speed=70.0)
    assert rating == "bad" and awp_thresh == 68.0

    # 3. Burst segmentation (0.35s gap + weapon switch split)
    shots = [
        {"tick": 100, "weapon": "AK-47"},  # tap (1)
        {"tick": 200, "weapon": "AK-47"},  # burst (3)
        {"tick": 206, "weapon": "AK-47"},
        {"tick": 212, "weapon": "AK-47"},
        {"tick": 218, "weapon": "USP-S"},  # weapon switch -> new burst (1)
        {"tick": 400, "weapon": "AK-47"},  # spray (5)
        {"tick": 406, "weapon": "AK-47"},
        {"tick": 412, "weapon": "AK-47"},
        {"tick": 418, "weapon": "AK-47"},
        {"tick": 424, "weapon": "AK-47"},
    ]
    bursts = segment_bursts(shots, tickrate=64, gap_sec=0.35)
    assert [len(b) for b in bursts] == [1, 3, 1, 5]

    # 4. Routing metrics (distance, idle time, sharp reversal backtrack, teleport skip)
    path = [
        {"tick": 0, "x": 0.0, "y": 0.0, "speed": 200.0, "mode": "run"},
        {"tick": 16, "x": 100.0, "y": 0.0, "speed": 200.0, "mode": "run"},
        {"tick": 32, "x": 20.0, "y": 0.0, "speed": 200.0, "mode": "run"},  # reversal
        {"tick": 64, "x": 20.0, "y": 0.0, "speed": 0.0, "mode": "idle"},   # 0.5s idle
        {"tick": 80, "x": 5000.0, "y": 5000.0, "speed": 0.0, "mode": "run"},  # teleport ignored
    ]
    rm = compute_routing_metrics(path, tickrate=64)
    assert rm["distance_m"] > 4.0 and rm["distance_m"] < 6.0  # ~180 units * 0.0254 = 4.57m
    assert rm["idle_sec"] == 0.5
    assert rm["backtrack_ratio"] > 0.0

    # 5. Coaching feedback generation
    scores = {"positioning": 62, "routing": 78, "movement": 70, "shooting": 82, "counter_strafe": 42}
    stats = {
        "rounds_played": 15,
        "survival_rate": 33.3,
        "opening_duels": 5,
        "opening_wins": 2,
        "early_deaths": 5,
        "untraded_deaths": 6,
        "total_distance_m": 2100.0,
        "walk_pct": 12.0,
        "run_pct": 68.0,
        "crouch_pct": 10.0,
        "air_pct": 2.0,
        "idle_pct": 8.0,
        "total_shots": 180,
        "precision_first_shots": 28,
        "hit_rate_pct": 26.5,
        "hs_rate_pct": 52.0,
        "avg_shots_per_kill": 10.5,
        "counter_strafe_good_pct": 42.9,
        "counter_strafe_perfect_pct": 21.4,
        "avg_first_shot_speed": 112.5,
        "moving_fire_count": 16,
        "crouch_spray_pct": 15.0,
        "flashed_shots": 9,
        "avg_settle_ms": 145.0,
    }
    round_reviews = [
        {
            "round_num": 3,
            "survived": False,
            "positioning": {"early_death": True, "untraded_death": True, "nearest_teammate_dist_m": 22.0},
            "routing": {"backtrack_ratio": 0.1, "idle_sec": 3.0},
            "movement": {"walk_pct": 10.0, "run_pct": 75.0, "crouch_pct": 5.0, "air_pct": 2.0, "idle_pct": 8.0},
            "shooting": {"flashed_shots": 3, "air_shots": 0, "shots": 14, "hit_rate_pct": 21.4},
            "counter_strafe": {"bad_count": 3, "precision_first_shots": 4, "good_pct": 25.0, "crouch_shot_count": 0},
        },
        {
            "round_num": 7,
            "survived": False,
            "positioning": {"early_death": True, "untraded_death": False, "nearest_teammate_dist_m": 18.0},
            "routing": {"backtrack_ratio": 0.35, "idle_sec": 4.0},
            "movement": {"walk_pct": 8.0, "run_pct": 78.0, "crouch_pct": 6.0, "air_pct": 1.0, "idle_pct": 7.0},
            "shooting": {"flashed_shots": 0, "air_shots": 0, "shots": 10, "hit_rate_pct": 30.0},
            "counter_strafe": {"bad_count": 2, "precision_first_shots": 3, "good_pct": 33.3, "crouch_shot_count": 1},
        },
    ]
    strengths, weaknesses, suggestions = generate_coaching_feedback(scores, stats, round_reviews)
    assert len(weaknesses) >= 1
    assert len(suggestions) >= 2
    assert any(s["dimension"] == "counter_strafe" and 3 in s["rounds"] for s in suggestions)
    assert all(s["priority"] in ("high", "medium", "low") and s["advice"] and s["drill"] for s in suggestions)


def test_review_sqlite_cache_and_invalidation(tmp_path: Path):
    from backend.db import StudioDB

    db = StudioDB(db_path=tmp_path / "review_cache.db")
    demo_file = tmp_path / "m.dem"
    demo_file.write_bytes(build_synthetic_source2_demo(map_name="de_mirage"))
    st = os.stat(demo_file)

    demo = db.upsert_scanned_demo(
        {
            "path": str(demo_file),
            "filename": demo_file.name,
            "ext": ".dem",
            "size_bytes": st.st_size,
            "mtime": st.st_mtime,
            "engine": "source2",
            "map_name": "de_mirage",
        }
    )
    did = demo["id"]
    payload = {"demo_id": did, "selected_player": {"steamid": "76561198000000001", "name": "donk", "team": "CT"}}

    assert db.get_review_cache(did, "76561198000000001", st.st_mtime, st.st_size) is None
    db.save_review_cache(did, "76561198000000001", st.st_mtime, st.st_size, payload)
    cached = db.get_review_cache(did, "76561198000000001", st.st_mtime, st.st_size)
    assert cached == payload

    # Invalidation on mtime or size change
    assert db.get_review_cache(did, "76561198000000001", st.st_mtime + 5.0, st.st_size) is None
    assert db.get_review_cache(did, "76561198000000001", st.st_mtime, st.st_size + 16) is None

    # Cascade delete when demo is removed
    assert db.delete_demo(did) is True
    assert db.get_review_cache(did, "76561198000000001", st.st_mtime, st.st_size) is None


@pytest.mark.skipif(
    not REAL_DEMO_CANDIDATE.is_file(),
    reason="Local real CS2 demo fixture not present",
)
def test_real_cs2_demo_match_review_and_export_api(client: TestClient):
    from backend.models import MatchReviewResponse

    job_id = client.post(
        "/api/scan/start",
        json={"paths": [str(REAL_DEMO_CANDIDATE)], "extensions": [".dem", ".demo"]},
    ).json()["job_id"]
    for _ in range(100):
        if client.get(f"/api/scan/status/{job_id}").json()["status"] == "completed":
            break
        time.sleep(0.05)

    demo_id = client.get("/api/demos").json()["demos"][0]["id"]

    # 1. Cold review (also auto-parses demo!)
    r1 = client.get(f"/api/demos/{demo_id}/review")
    assert r1.status_code == 200, r1.text
    data = r1.json()

    # Validate strict Pydantic contract & zero NaN/Infinity JSON
    validated = MatchReviewResponse.model_validate(data)
    json.dumps(data, allow_nan=False)

    assert validated.demo_id == demo_id
    assert validated.map_name == "de_ancient"
    assert len(validated.players) >= 2
    assert len(validated.rounds) >= 10
    assert 0 <= validated.summary.overall_score <= 100
    assert validated.summary.grade in ("S", "A+", "A", "B+", "B", "C+", "C", "D")
    assert len(validated.summary.suggestions) >= 1

    # Check per-round movement percentages, routing path, and counter-strafe details
    first_round = validated.rounds[0]
    mv = first_round.movement
    total_pct = mv.walk_pct + mv.run_pct + mv.crouch_pct + mv.air_pct + mv.idle_pct
    assert 98.0 <= total_pct <= 102.0
    assert len(first_round.routing.path) >= 5
    assert first_round.routing.bounds.max_x > first_round.routing.bounds.min_x

    # 2. Cached review hit should return identical payload quickly
    r2 = client.get(f"/api/demos/{demo_id}/review", params={"steamid": validated.selected_player.steamid})
    assert r2.status_code == 200
    assert r2.json()["summary"]["overall_score"] == validated.summary.overall_score

    # 3. Switching player works
    other_player = next(p for p in validated.players if p.steamid != validated.selected_player.steamid)
    r3 = client.get(f"/api/demos/{demo_id}/review", params={"steamid": other_player.steamid})
    assert r3.status_code == 200
    assert r3.json()["selected_player"]["steamid"] == other_player.steamid

    # 4. Markdown coaching report export
    exp = client.post(
        f"/api/demos/{demo_id}/review/export",
        json={"steamid": validated.selected_player.steamid},
    )
    assert exp.status_code == 200, exp.text
    edata = exp.json()
    assert edata["filename"].endswith(".md")
    assert validated.selected_player.name in edata["content"]
    assert "复盘" in edata["content"] or "急停" in edata["content"]


# ---------------------------------------------------------------------------
# 8. T-Side Role Classification & Lurker / Tumor Analysis Tests
# ---------------------------------------------------------------------------


def test_t_side_unit_clustering_roles_and_lurker_tumor_scoring():
    from backend.t_side import (
        classify_lurker_verdict,
        classify_round_roles,
        cluster_main_pack,
        evaluate_lurk_round,
    )

    # 1. Spatial pack clustering: 4 T players grouped near A site (~5m apart), 1 solo lurker far away (~50m)
    positions = {
        "p_entry": (0.0, 0.0),
        "p_trade": (120.0, 50.0),
        "p_support": (220.0, -40.0),
        "p_flex": (300.0, 80.0),
        "p_lurker": (2200.0, 1800.0),
    }
    pack, centroid = cluster_main_pack(positions, link_dist_m=18.0)
    assert pack == {"p_entry", "p_trade", "p_support", "p_flex"}
    assert "p_lurker" not in pack
    assert centroid[0] < 400.0 and centroid[1] < 200.0

    # 2. Per-round 5-role classification
    round_metrics = {
        "p_entry": {
            "solo_time_pct": 5.0,
            "avg_dist_to_pack_m": 4.2,
            "lead_ratio": 0.85,
            "took_pack_opening": True,
            "trade_support_ratio": 0.2,
            "had_trade_event": False,
            "utility_count": 0,
            "planted_bomb": False,
        },
        "p_trade": {
            "solo_time_pct": 8.0,
            "avg_dist_to_pack_m": 6.5,
            "lead_ratio": 0.35,
            "took_pack_opening": False,
            "trade_support_ratio": 0.72,
            "had_trade_event": True,
            "utility_count": 1,
            "planted_bomb": False,
        },
        "p_support": {
            "solo_time_pct": 6.0,
            "avg_dist_to_pack_m": 8.0,
            "lead_ratio": 0.15,
            "took_pack_opening": False,
            "trade_support_ratio": 0.2,
            "had_trade_event": False,
            "utility_count": 3,
            "planted_bomb": True,
        },
        "p_flex": {
            "solo_time_pct": 22.0,
            "avg_dist_to_pack_m": 15.0,
            "lead_ratio": 0.2,
            "took_pack_opening": False,
            "trade_support_ratio": 0.1,
            "had_trade_event": False,
            "utility_count": 0,
            "planted_bomb": False,
        },
        "p_lurker": {
            "solo_time_pct": 76.0,
            "avg_dist_to_pack_m": 32.0,
            "lead_ratio": 0.1,
            "took_pack_opening": False,
            "trade_support_ratio": 0.0,
            "had_trade_event": False,
            "utility_count": 0,
            "planted_bomb": False,
        },
    }
    roles = classify_round_roles(round_metrics)
    assert roles == {
        "p_entry": "entry",
        "p_trade": "trade",
        "p_support": "support",
        "p_flex": "flex",
        "p_lurker": "lurker",
    }

    # 3. Elite lurker vs severe tumor scoring & verdicts
    elite = evaluate_lurk_round(
        ct_pinned_count=2,
        flank_kills=2,
        impact_kills=2,
        exit_garbage_kills=0,
        sync_lag_sec=3.0,
        pack_wiped_while_far=False,
        solo_early_death=False,
        t_won=True,
        lurker_damage=185,
        avg_dist_to_pack_m=28.0,
    )
    assert elite["pack_impact_score"] >= 80
    assert elite["win_impact_score"] >= 80
    assert elite["tumor_index"] < 28
    assert classify_lurker_verdict(4, elite["tumor_index"]) == ("elite_lurker", "黄金自由人")

    tumor = evaluate_lurk_round(
        ct_pinned_count=0,
        flank_kills=0,
        impact_kills=0,
        exit_garbage_kills=2,
        sync_lag_sec=None,
        pack_wiped_while_far=True,
        solo_early_death=False,
        t_won=False,
        lurker_damage=110,
        avg_dist_to_pack_m=38.0,
    )
    assert tumor["pack_impact_score"] <= 30
    assert tumor["tumor_index"] >= 70
    assert classify_lurker_verdict(5, tumor["tumor_index"]) == ("tumor", "严重脱离 · 团队瘤子")

    assert classify_lurker_verdict(0, 0) == ("pack_player", "主力大部队")


def test_t_side_sqlite_cache_invalidation_and_cascade(tmp_path: Path):
    from backend.db import StudioDB

    db = StudioDB(db_path=tmp_path / "t_side_cache.db")
    demo_file = tmp_path / "t_match.dem"
    demo_file.write_bytes(build_synthetic_source2_demo(map_name="de_ancient"))
    st = os.stat(demo_file)

    demo = db.upsert_scanned_demo(
        {
            "path": str(demo_file),
            "filename": demo_file.name,
            "ext": ".dem",
            "size_bytes": st.st_size,
            "mtime": st.st_mtime,
            "engine": "source2",
            "map_name": "de_ancient",
        }
    )
    did = demo["id"]
    payload = {"demo_id": did, "t_rounds_count": 12, "t_wins_count": 7}

    assert db.get_t_side_cache(did, st.st_mtime, st.st_size) is None
    db.save_t_side_cache(did, st.st_mtime, st.st_size, payload)
    assert db.get_t_side_cache(did, st.st_mtime, st.st_size) == payload

    # Mtime or size change invalidates cache
    assert db.get_t_side_cache(did, st.st_mtime + 10.0, st.st_size) is None
    assert db.get_t_side_cache(did, st.st_mtime, st.st_size + 64) is None

    # Cascade delete when demo removed
    assert db.delete_demo(did) is True
    assert db.get_t_side_cache(did, st.st_mtime, st.st_size) is None


@pytest.mark.skipif(
    not REAL_DEMO_CANDIDATE.is_file(),
    reason="Local real CS2 demo fixture not present",
)
def test_real_cs2_demo_t_side_analysis_and_export_api(client: TestClient):
    from backend.models import TSideAnalysisResponse

    job_id = client.post(
        "/api/scan/start",
        json={"paths": [str(REAL_DEMO_CANDIDATE)], "extensions": [".dem", ".demo"]},
    ).json()["job_id"]
    for _ in range(100):
        if client.get(f"/api/scan/status/{job_id}").json()["status"] == "completed":
            break
        time.sleep(0.05)

    demo_id = client.get("/api/demos").json()["demos"][0]["id"]

    # 1. Cold T-side analysis (auto-parses demo if needed)
    r1 = client.get(f"/api/demos/{demo_id}/t-side-analysis")
    assert r1.status_code == 200, r1.text
    data = r1.json()

    # Strict Pydantic schema + zero NaN/Infinity JSON
    validated = TSideAnalysisResponse.model_validate(data)
    json.dumps(data, allow_nan=False)

    assert validated.demo_id == demo_id
    assert validated.map_name == "de_ancient"
    assert validated.t_rounds_count >= 12
    assert len(validated.rounds) == validated.t_rounds_count
    assert len(validated.players) >= 5

    # Verify both halves are separated cleanly on a full match
    halves = {r.half for r in validated.rounds}
    assert 1 in halves and 2 in halves

    # Verify role diversity & lurker detail populated on lurker rounds
    seen_roles = {pr.role for r in validated.rounds for pr in r.player_roles}
    assert {"entry", "lurker"}.issubset(seen_roles)
    lurk_rounds = [r for r in validated.rounds if r.has_lurker]
    assert len(lurk_rounds) >= 1
    assert any(pr.lurk_detail is not None for r in lurk_rounds for pr in r.player_roles if pr.is_lurker)
    assert len(lurk_rounds[0].pack_centroid_path) >= 2

    # 2. Cached hit returns identical metrics
    r2 = client.get(f"/api/demos/{demo_id}/t-side-analysis")
    assert r2.status_code == 200
    assert r2.json()["t_win_rate"] == validated.t_win_rate

    # 3. Markdown report export
    exp = client.post(f"/api/demos/{demo_id}/t-side-analysis/export")
    assert exp.status_code == 200, exp.text
    edata = exp.json()
    assert edata["filename"].endswith(".md")
    assert "自由人" in edata["content"] and "瘤子" in edata["content"]


# ---------------------------------------------------------------------------
# 9. Perfect World (Wmpvp) .zip Archive Demo Tests (Synthetic + Real Folder)
# ---------------------------------------------------------------------------


def test_wmpvp_zip_archive_unit_and_non_demo_zip_ignored(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    import zipfile

    from backend.archive import resolve_playable_demo_path
    from backend.scanner import peek_demo_header

    cache_dir = tmp_path / "extracted_cache"
    monkeypatch.setenv("CS2_STUDIO_CACHE_DIR", str(cache_dir))

    wmpvp_dir = tmp_path / "AppData" / "Roaming" / "Wmpvp" / "demo"
    wmpvp_dir.mkdir(parents=True)

    # 1. Valid Wmpvp .zip containing a Source 2 PBDEMS2 .dem
    demo_bytes = build_synthetic_source2_demo(
        map_name="de_train",
        server_name="完美世界竞技平台天梯服务器",
        client_name="TestPlayer",
    )
    valid_zip = wmpvp_dir / "9219892717416042281_0.zip"
    with zipfile.ZipFile(valid_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("9219892717416042281_0.dem", demo_bytes)

    # 2. Unrelated non-demo .zip (MUST be skipped by scanner)
    junk_zip = wmpvp_dir / "unrelated_archive.zip"
    with zipfile.ZipFile(junk_zip, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("readme.txt", "not a cs2 demo")

    # Fast header peek directly from zip stream
    hdr = peek_demo_header(str(valid_zip))
    assert hdr["engine"] == "source2"
    assert hdr["map_name"] == "de_train"
    assert "完美世界" in hdr["server_name"]

    # Scan parent AppData directory with skip_system_dirs=True (must NOT skip Wmpvp!)
    job_id = client.post(
        "/api/scan/start",
        json={
            "paths": [str(tmp_path / "AppData")],
            "extensions": [".dem", ".demo", ".zip"],
            "skip_system_dirs": True,
        },
    ).json()["job_id"]
    for _ in range(100):
        st = client.get(f"/api/scan/status/{job_id}").json()
        if st["status"] in ("completed", "error"):
            break
        time.sleep(0.05)

    assert st["status"] == "completed"
    assert st["found_count"] == 1
    demos = client.get("/api/demos").json()["demos"]
    assert len(demos) == 1
    assert demos[0]["filename"] == "9219892717416042281_0.zip"
    assert demos[0]["ext"] == ".zip"
    assert demos[0]["engine"] == "source2"
    assert demos[0]["map_name"] == "de_train"

    # Transparent extraction cache reuse
    extracted1 = resolve_playable_demo_path(str(valid_zip))
    assert extracted1.lower().endswith(".dem")
    assert Path(extracted1).is_file()
    assert Path(extracted1).read_bytes() == demo_bytes
    mtime1 = os.path.getmtime(extracted1)
    extracted2 = resolve_playable_demo_path(str(valid_zip))
    assert extracted2 == extracted1
    assert os.path.getmtime(extracted2) == mtime1

    # Launch command & CFG export resolve .zip -> playable .dem
    launch = client.post(
        "/api/system/launch-cs2",
        json={"demo_path": str(valid_zip), "start_tick": 6400, "player_name": "TestPlayer"},
    )
    assert launch.status_code == 200
    cmd = launch.json()["command"]
    assert ".dem" in cmd and ".zip" not in cmd


REAL_WMPVP_DIR = Path(r"C:\Users\longb\AppData\Roaming\Wmpvp\demo")


@pytest.mark.skipif(
    not REAL_WMPVP_DIR.is_dir(),
    reason="Local Perfect World (Wmpvp) demo directory not present",
)
def test_real_wmpvp_demo_folder_scan_parse_review_and_tside(
    client: TestClient, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
):
    from backend.models import MatchReviewResponse, TSideAnalysisResponse

    monkeypatch.setenv("CS2_STUDIO_CACHE_DIR", str(tmp_path / "wmpvp_cache"))

    # 1. GET /api/drives must include 完美世界竞技平台 (Wmpvp) with exists=True
    drives = client.get("/api/drives").json()
    wmpvp_chips = [
        p for p in drives["suggested_paths"]
        if "wmpvp" in p["path"].lower() or "完美" in p["label"]
    ]
    assert len(wmpvp_chips) >= 1 and any(p["exists"] for p in wmpvp_chips), drives["suggested_paths"]

    # 2. Scan real Wmpvp\demo with default extensions (.dem, .demo, .zip)
    job_id = client.post(
        "/api/scan/start",
        json={"paths": [str(REAL_WMPVP_DIR)], "skip_system_dirs": True},
    ).json()["job_id"]
    for _ in range(200):
        st = client.get(f"/api/scan/status/{job_id}").json()
        if st["status"] in ("completed", "error"):
            break
        time.sleep(0.05)

    assert st["status"] == "completed", st
    demos = client.get("/api/demos", params={"ext": ".zip"}).json()["demos"]
    assert len(demos) >= 1, "Expected real Wmpvp .zip demos to be discovered"
    assert all(d["engine"] == "source2" and d["map_name"] for d in demos)

    # 3. Pick smallest real Wmpvp .zip demo and run full parse + 2D replay + Match Review + T-Side Analysis
    target = min(demos, key=lambda d: d["size_bytes"])
    did = target["id"]

    parsed = client.post(f"/api/demos/{did}/parse")
    assert parsed.status_code == 200, parsed.text
    pdata = parsed.json()
    assert pdata["demo"]["parsed"] is True
    assert len(pdata["players"]) >= 2
    assert len(pdata["rounds"]) >= 1

    # 2D replay
    r0 = pdata["rounds"][0]
    replay = client.get(
        f"/api/demos/{did}/replay",
        params={"start_tick": r0["start_tick"], "end_tick": r0["start_tick"] + 640, "step": 16},
    )
    assert replay.status_code == 200, replay.text
    assert len(replay.json()["frames"]) >= 1

    # Match Review
    rev = client.get(f"/api/demos/{did}/review")
    assert rev.status_code == 200, rev.text
    MatchReviewResponse.model_validate(rev.json())
    json.dumps(rev.json(), allow_nan=False)

    # T-Side Analysis
    tside = client.get(f"/api/demos/{did}/t-side-analysis")
    assert tside.status_code == 200, tside.text
    TSideAnalysisResponse.model_validate(tside.json())
    json.dumps(tside.json(), allow_nan=False)

    # Launch CS2 resolves archive to extracted .dem
    launch = client.post(
        "/api/system/launch-cs2",
        json={"demo_path": target["path"], "start_tick": 1280},
    )
    assert launch.status_code == 200
    assert ".dem" in launch.json()["command"] and ".zip" not in launch.json()["command"]




