"""SQLite persistence layer for CS2 Demo Studio."""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Union


def get_default_db_path() -> Path:
    """Resolve database path, respecting CS2_STUDIO_DB env var for tests."""
    env_path = os.environ.get("CS2_STUDIO_DB")
    if env_path:
        p = Path(env_path)
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    db_dir = Path(local_app_data) / "CS2DemoStudio"
    db_dir.mkdir(parents=True, exist_ok=True)
    return db_dir / "studio.db"


def _to_int_id(val: Union[int, str, None]) -> Optional[int]:
    if val is None or val == "":
        return None
    try:
        return int(val)
    except (ValueError, TypeError):
        return None


class StudioDB:
    """Thread-safe SQLite store for demos, parsed cache, highlights, and clip queue."""

    def __init__(self, db_path: Optional[str | Path] = None) -> None:
        self.db_path = Path(db_path) if db_path else get_default_db_path()
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._lock = threading.RLock()
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(str(self.db_path), timeout=30.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("PRAGMA journal_mode = WAL;")
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._lock, self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS demos (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    path TEXT UNIQUE NOT NULL,
                    norm_path TEXT UNIQUE NOT NULL,
                    filename TEXT NOT NULL,
                    ext TEXT NOT NULL,
                    size_bytes INTEGER NOT NULL DEFAULT 0,
                    mtime REAL NOT NULL DEFAULT 0,
                    engine TEXT NOT NULL DEFAULT 'unknown',
                    map_name TEXT NOT NULL DEFAULT '',
                    server_name TEXT NOT NULL DEFAULT '',
                    client_name TEXT NOT NULL DEFAULT '',
                    duration_sec REAL NOT NULL DEFAULT 0,
                    tickrate INTEGER NOT NULL DEFAULT 64,
                    total_ticks INTEGER NOT NULL DEFAULT 0,
                    parsed INTEGER NOT NULL DEFAULT 0,
                    highlight_count INTEGER NOT NULL DEFAULT 0,
                    players_count INTEGER NOT NULL DEFAULT 0,
                    score_ct INTEGER NOT NULL DEFAULT 0,
                    score_t INTEGER NOT NULL DEFAULT 0,
                    parse_error TEXT,
                    parsed_mtime REAL,
                    parsed_size INTEGER,
                    parsed_json TEXT,
                    updated_at REAL NOT NULL DEFAULT 0
                );

                CREATE INDEX IF NOT EXISTS idx_demos_map ON demos(map_name);
                CREATE INDEX IF NOT EXISTS idx_demos_ext ON demos(ext);
                CREATE INDEX IF NOT EXISTS idx_demos_mtime ON demos(mtime DESC);

                CREATE TABLE IF NOT EXISTS highlights (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    demo_id INTEGER NOT NULL,
                    demo_filename TEXT NOT NULL DEFAULT '',
                    demo_path TEXT NOT NULL DEFAULT '',
                    map_name TEXT NOT NULL DEFAULT '',
                    round_num INTEGER NOT NULL DEFAULT 0,
                    player_steamid TEXT NOT NULL DEFAULT '',
                    player_name TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT 'STYLE',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    weapons_json TEXT NOT NULL DEFAULT '[]',
                    kill_count INTEGER NOT NULL DEFAULT 0,
                    hs_count INTEGER NOT NULL DEFAULT 0,
                    score INTEGER NOT NULL DEFAULT 0,
                    start_tick INTEGER NOT NULL DEFAULT 0,
                    end_tick INTEGER NOT NULL DEFAULT 0,
                    first_kill_tick INTEGER NOT NULL DEFAULT 0,
                    last_kill_tick INTEGER NOT NULL DEFAULT 0,
                    duration_sec REAL NOT NULL DEFAULT 0,
                    kills_json TEXT NOT NULL DEFAULT '[]',
                    FOREIGN KEY (demo_id) REFERENCES demos(id) ON DELETE CASCADE
                );

                CREATE INDEX IF NOT EXISTS idx_highlights_demo ON highlights(demo_id);
                CREATE INDEX IF NOT EXISTS idx_highlights_score ON highlights(score DESC);
                CREATE INDEX IF NOT EXISTS idx_highlights_category ON highlights(category);
                CREATE INDEX IF NOT EXISTS idx_highlights_player ON highlights(player_name);

                CREATE TABLE IF NOT EXISTS clips (
                    clip_id INTEGER PRIMARY KEY AUTOINCREMENT,
                    highlight_id INTEGER NOT NULL DEFAULT 0,
                    demo_id INTEGER NOT NULL DEFAULT 0,
                    demo_filename TEXT NOT NULL DEFAULT '',
                    demo_path TEXT NOT NULL DEFAULT '',
                    map_name TEXT NOT NULL DEFAULT '',
                    round_num INTEGER NOT NULL DEFAULT 0,
                    player_steamid TEXT NOT NULL DEFAULT '',
                    player_name TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    category TEXT NOT NULL DEFAULT 'STYLE',
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    weapons_json TEXT NOT NULL DEFAULT '[]',
                    kill_count INTEGER NOT NULL DEFAULT 0,
                    hs_count INTEGER NOT NULL DEFAULT 0,
                    score INTEGER NOT NULL DEFAULT 0,
                    start_tick INTEGER NOT NULL DEFAULT 0,
                    end_tick INTEGER NOT NULL DEFAULT 0,
                    first_kill_tick INTEGER NOT NULL DEFAULT 0,
                    last_kill_tick INTEGER NOT NULL DEFAULT 0,
                    duration_sec REAL NOT NULL DEFAULT 0,
                    kills_json TEXT NOT NULL DEFAULT '[]',
                    order_index INTEGER NOT NULL DEFAULT 0,
                    pre_roll_sec REAL NOT NULL DEFAULT 4.0,
                    post_roll_sec REAL NOT NULL DEFAULT 2.5,
                    note TEXT NOT NULL DEFAULT '',
                    custom_start_tick INTEGER,
                    custom_end_tick INTEGER,
                    created_at REAL NOT NULL DEFAULT 0
                );

                CREATE INDEX IF NOT EXISTS idx_clips_order ON clips(order_index ASC);

                CREATE TABLE IF NOT EXISTS review_cache (
                    demo_id INTEGER NOT NULL,
                    steamid TEXT NOT NULL,
                    file_mtime REAL NOT NULL,
                    file_size INTEGER NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at REAL NOT NULL DEFAULT 0,
                    PRIMARY KEY (demo_id, steamid),
                    FOREIGN KEY (demo_id) REFERENCES demos(id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS t_side_cache (
                    demo_id INTEGER PRIMARY KEY,
                    file_mtime REAL NOT NULL,
                    file_size INTEGER NOT NULL,
                    payload_json TEXT NOT NULL,
                    updated_at REAL NOT NULL DEFAULT 0,
                    FOREIGN KEY (demo_id) REFERENCES demos(id) ON DELETE CASCADE
                );
                """
            )

    @staticmethod
    def _row_to_demo(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": int(row["id"]),
            "path": row["path"],
            "filename": row["filename"],
            "ext": row["ext"],
            "size_bytes": int(row["size_bytes"] or 0),
            "mtime": float(row["mtime"] or 0.0),
            "engine": row["engine"] or "unknown",
            "map_name": row["map_name"] or "",
            "server_name": row["server_name"] or "",
            "client_name": row["client_name"] or "",
            "duration_sec": float(row["duration_sec"] or 0.0),
            "tickrate": int(row["tickrate"] or 64),
            "total_ticks": int(row["total_ticks"] or 0),
            "parsed": bool(row["parsed"]),
            "highlight_count": int(row["highlight_count"] or 0),
            "players_count": int(row["players_count"] or 0),
            "score_ct": int(row["score_ct"] or 0),
            "score_t": int(row["score_t"] or 0),
            "parse_error": row["parse_error"],
        }

    @staticmethod
    def _row_to_highlight(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "id": int(row["id"]),
            "demo_id": int(row["demo_id"]),
            "demo_filename": row["demo_filename"] or "",
            "demo_path": row["demo_path"] or "",
            "map_name": row["map_name"] or "",
            "round_num": int(row["round_num"] or 0),
            "player_steamid": row["player_steamid"] or "",
            "player_name": row["player_name"] or "",
            "title": row["title"] or "",
            "category": row["category"] or "STYLE",
            "tags": json.loads(row["tags_json"] or "[]"),
            "weapons": json.loads(row["weapons_json"] or "[]"),
            "kill_count": int(row["kill_count"] or 0),
            "hs_count": int(row["hs_count"] or 0),
            "score": int(row["score"] or 0),
            "start_tick": int(row["start_tick"] or 0),
            "end_tick": int(row["end_tick"] or 0),
            "first_kill_tick": int(row["first_kill_tick"] or 0),
            "last_kill_tick": int(row["last_kill_tick"] or 0),
            "duration_sec": float(row["duration_sec"] or 0.0),
            "kills": json.loads(row["kills_json"] or "[]"),
        }

    @staticmethod
    def _row_to_clip(row: sqlite3.Row) -> Dict[str, Any]:
        clip_id = int(row["clip_id"])
        hl_id = int(row["highlight_id"] or 0) or clip_id
        return {
            "clip_id": clip_id,
            "id": hl_id,
            "demo_id": int(row["demo_id"] or 0),
            "demo_filename": row["demo_filename"] or "",
            "demo_path": row["demo_path"] or "",
            "map_name": row["map_name"] or "",
            "round_num": int(row["round_num"] or 0),
            "player_steamid": row["player_steamid"] or "",
            "player_name": row["player_name"] or "",
            "title": row["title"] or "",
            "category": row["category"] or "STYLE",
            "tags": json.loads(row["tags_json"] or "[]"),
            "weapons": json.loads(row["weapons_json"] or "[]"),
            "kill_count": int(row["kill_count"] or 0),
            "hs_count": int(row["hs_count"] or 0),
            "score": int(row["score"] or 0),
            "start_tick": int(row["start_tick"] or 0),
            "end_tick": int(row["end_tick"] or 0),
            "first_kill_tick": int(row["first_kill_tick"] or 0),
            "last_kill_tick": int(row["last_kill_tick"] or 0),
            "duration_sec": float(row["duration_sec"] or 0.0),
            "kills": json.loads(row["kills_json"] or "[]"),
            "order_index": int(row["order_index"] or 0),
            "pre_roll_sec": float(row["pre_roll_sec"] if row["pre_roll_sec"] is not None else 4.0),
            "post_roll_sec": float(row["post_roll_sec"] if row["post_roll_sec"] is not None else 2.5),
            "note": row["note"] or "",
            "custom_start_tick": row["custom_start_tick"],
            "custom_end_tick": row["custom_end_tick"],
        }

    # --- Demos ---

    def upsert_scanned_demo(self, demo_info: Dict[str, Any]) -> Dict[str, Any]:
        """Insert or update scanned demo metadata. Invalidates parse cache if mtime/size changed."""
        path = os.path.abspath(demo_info["path"])
        norm_path = os.path.normcase(path)
        filename = demo_info.get("filename") or os.path.basename(path)
        ext = (demo_info.get("ext") or os.path.splitext(filename)[1]).lower()
        size_bytes = int(demo_info.get("size_bytes", 0))
        mtime = float(demo_info.get("mtime", 0.0))
        engine = demo_info.get("engine") or "unknown"
        map_name = demo_info.get("map_name") or ""
        server_name = demo_info.get("server_name") or ""
        client_name = demo_info.get("client_name") or ""
        duration_sec = float(demo_info.get("duration_sec", 0.0))
        tickrate = int(demo_info.get("tickrate", 64) or 64)
        total_ticks = int(demo_info.get("total_ticks", 0) or 0)
        now = time.time()

        with self._lock, self._connect() as conn:
            existing = conn.execute(
                "SELECT * FROM demos WHERE norm_path = ? OR path = ?", (norm_path, path)
            ).fetchone()

            if existing is None:
                cur = conn.execute(
                    """
                    INSERT INTO demos (
                        path, norm_path, filename, ext, size_bytes, mtime, engine,
                        map_name, server_name, client_name, duration_sec, tickrate,
                        total_ticks, parsed, highlight_count, players_count,
                        score_ct, score_t, parse_error, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, NULL, ?)
                    """,
                    (
                        path, norm_path, filename, ext, size_bytes, mtime, engine,
                        map_name, server_name, client_name, duration_sec, tickrate,
                        total_ticks, now,
                    ),
                )
                demo_id = int(cur.lastrowid)
            else:
                demo_id = int(existing["id"])
                prev_parsed = bool(existing["parsed"])
                prev_mtime = existing["parsed_mtime"]
                prev_size = existing["parsed_size"]
                changed = (
                    abs(float(existing["mtime"] or 0.0) - mtime) > 1e-3
                    or int(existing["size_bytes"] or 0) != size_bytes
                    or (prev_parsed and (
                        prev_mtime is None
                        or abs(float(prev_mtime) - mtime) > 1e-3
                        or prev_size != size_bytes
                    ))
                )

                if changed:
                    conn.execute("DELETE FROM highlights WHERE demo_id = ?", (demo_id,))
                    conn.execute("DELETE FROM review_cache WHERE demo_id = ?", (demo_id,))
                    conn.execute("DELETE FROM t_side_cache WHERE demo_id = ?", (demo_id,))
                    conn.execute(
                        """
                        UPDATE demos SET
                            path = ?, norm_path = ?, filename = ?, ext = ?, size_bytes = ?, mtime = ?,
                            engine = ?, map_name = ?, server_name = ?, client_name = ?,
                            duration_sec = ?, tickrate = ?, total_ticks = ?,
                            parsed = 0, highlight_count = 0, players_count = 0,
                            score_ct = 0, score_t = 0, parse_error = NULL,
                            parsed_mtime = NULL, parsed_size = NULL, parsed_json = NULL,
                            updated_at = ?
                        WHERE id = ?
                        """,
                        (
                            path, norm_path, filename, ext, size_bytes, mtime,
                            engine, map_name, server_name, client_name,
                            duration_sec, tickrate, total_ticks, now, demo_id,
                        ),
                    )
                else:
                    new_map = existing["map_name"] or map_name
                    new_server = existing["server_name"] or server_name
                    new_client = existing["client_name"] or client_name
                    new_engine = engine if engine != "unknown" else existing["engine"]
                    conn.execute(
                        """
                        UPDATE demos SET
                            engine = ?, map_name = ?, server_name = ?, client_name = ?, updated_at = ?
                        WHERE id = ?
                        """,
                        (new_engine, new_map, new_server, new_client, now, demo_id),
                    )

            row = conn.execute("SELECT * FROM demos WHERE id = ?", (demo_id,)).fetchone()
            return self._row_to_demo(row)

    def get_demo(self, demo_id: Union[int, str]) -> Optional[Dict[str, Any]]:
        did = _to_int_id(demo_id)
        if did is None:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM demos WHERE id = ?", (did,)).fetchone()
            return self._row_to_demo(row) if row else None

    def get_demo_cache_state(self, demo_id: Union[int, str]) -> Optional[Dict[str, Any]]:
        did = _to_int_id(demo_id)
        if did is None:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM demos WHERE id = ?", (did,)).fetchone()
            if not row:
                return None
            demo = self._row_to_demo(row)
            parsed_blob = json.loads(row["parsed_json"]) if row["parsed_json"] else {}
            highlights = [
                self._row_to_highlight(h)
                for h in conn.execute(
                    "SELECT * FROM highlights WHERE demo_id = ? ORDER BY score DESC, round_num ASC, start_tick ASC",
                    (did,),
                ).fetchall()
            ]
            return {
                "demo": demo,
                "players": parsed_blob.get("players", []),
                "rounds": parsed_blob.get("rounds", []),
                "highlights": highlights,
                "parsed_mtime": row["parsed_mtime"],
                "parsed_size": row["parsed_size"],
            }

    def is_cache_valid(self, demo_id: Union[int, str]) -> bool:
        """Return True if demo is parsed and on-disk mtime/size still match parsed cache."""
        did = _to_int_id(demo_id)
        if did is None:
            return False
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT path, parsed, parsed_mtime, parsed_size FROM demos WHERE id = ?",
                (did,),
            ).fetchone()
            if not row or not row["parsed"]:
                return False
            path = row["path"]
            if not os.path.exists(path):
                return False
            try:
                st = os.stat(path)
            except OSError:
                return False
            if row["parsed_mtime"] is None or row["parsed_size"] is None:
                return False
            return abs(float(row["parsed_mtime"]) - st.st_mtime) <= 1e-3 and int(row["parsed_size"]) == st.st_size

    def save_parsed_demo(
        self,
        demo_id: Union[int, str],
        summary_updates: Dict[str, Any],
        players: List[Dict[str, Any]],
        rounds: List[Dict[str, Any]],
        highlights: List[Dict[str, Any]],
        file_mtime: Optional[float] = None,
        file_size: Optional[int] = None,
    ) -> Dict[str, Any]:
        """Persist deep-parsed demo results, players, rounds, and highlights."""
        did = _to_int_id(demo_id)
        if did is None:
            raise KeyError(f"Invalid demo_id: {demo_id}")
        now = time.time()
        parsed_json = json.dumps({"players": players, "rounds": rounds}, ensure_ascii=False)

        with self._lock, self._connect() as conn:
            existing = conn.execute("SELECT * FROM demos WHERE id = ?", (did,)).fetchone()
            if not existing:
                raise KeyError(f"Demo {did} not found")

            mtime_val = file_mtime if file_mtime is not None else float(existing["mtime"] or 0.0)
            size_val = file_size if file_size is not None else int(existing["size_bytes"] or 0)

            conn.execute(
                """
                UPDATE demos SET
                    engine = ?,
                    map_name = ?,
                    server_name = ?,
                    client_name = ?,
                    duration_sec = ?,
                    tickrate = ?,
                    total_ticks = ?,
                    parsed = 1,
                    highlight_count = ?,
                    players_count = ?,
                    score_ct = ?,
                    score_t = ?,
                    parse_error = NULL,
                    mtime = ?,
                    size_bytes = ?,
                    parsed_mtime = ?,
                    parsed_size = ?,
                    parsed_json = ?,
                    updated_at = ?
                WHERE id = ?
                """,
                (
                    summary_updates.get("engine") or existing["engine"] or "source2",
                    summary_updates.get("map_name") or existing["map_name"] or "",
                    summary_updates.get("server_name") or existing["server_name"] or "",
                    summary_updates.get("client_name") or existing["client_name"] or "",
                    float(summary_updates.get("duration_sec", existing["duration_sec"] or 0.0)),
                    int(summary_updates.get("tickrate", existing["tickrate"] or 64) or 64),
                    int(summary_updates.get("total_ticks", existing["total_ticks"] or 0) or 0),
                    len(highlights),
                    len(players),
                    int(summary_updates.get("score_ct", 0) or 0),
                    int(summary_updates.get("score_t", 0) or 0),
                    mtime_val,
                    size_val,
                    mtime_val,
                    size_val,
                    parsed_json,
                    now,
                    did,
                ),
            )

            conn.execute("DELETE FROM highlights WHERE demo_id = ?", (did,))
            for h in highlights:
                cur = conn.execute(
                    """
                    INSERT INTO highlights (
                        demo_id, demo_filename, demo_path, map_name, round_num,
                        player_steamid, player_name, title, category, tags_json, weapons_json,
                        kill_count, hs_count, score, start_tick, end_tick,
                        first_kill_tick, last_kill_tick, duration_sec, kills_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        did,
                        h.get("demo_filename") or existing["filename"],
                        h.get("demo_path") or existing["path"],
                        h.get("map_name") or summary_updates.get("map_name") or existing["map_name"] or "",
                        int(h.get("round_num", 0)),
                        str(h.get("player_steamid", "")),
                        str(h.get("player_name", "")),
                        str(h.get("title", "")),
                        str(h.get("category", "STYLE")),
                        json.dumps(h.get("tags", []), ensure_ascii=False),
                        json.dumps(h.get("weapons", []), ensure_ascii=False),
                        int(h.get("kill_count", 0)),
                        int(h.get("hs_count", 0)),
                        int(h.get("score", 0)),
                        int(h.get("start_tick", 0)),
                        int(h.get("end_tick", 0)),
                        int(h.get("first_kill_tick", 0)),
                        int(h.get("last_kill_tick", 0)),
                        float(h.get("duration_sec", 0.0)),
                        json.dumps(h.get("kills", []), ensure_ascii=False),
                    ),
                )
                h["id"] = int(cur.lastrowid)
                h["demo_id"] = did

            row = conn.execute("SELECT * FROM demos WHERE id = ?", (did,)).fetchone()
            return self._row_to_demo(row)

    def save_parse_error(self, demo_id: Union[int, str], error_msg: str) -> Optional[Dict[str, Any]]:
        did = _to_int_id(demo_id)
        if did is None:
            return None
        with self._lock, self._connect() as conn:
            conn.execute(
                "UPDATE demos SET parse_error = ?, parsed = 0, updated_at = ? WHERE id = ?",
                (error_msg, time.time(), did),
            )
            row = conn.execute("SELECT * FROM demos WHERE id = ?", (did,)).fetchone()
            return self._row_to_demo(row) if row else None

    def list_demos(
        self,
        q: Optional[str] = None,
        map_name: Optional[str] = None,
        ext: Optional[str] = None,
        only_parsed: Optional[bool] = None,
    ) -> List[Dict[str, Any]]:
        clauses: List[str] = []
        params: List[Any] = []

        if q:
            like = f"%{q.strip()}%"
            clauses.append("(filename LIKE ? OR path LIKE ? OR map_name LIKE ? OR server_name LIKE ? OR client_name LIKE ?)")
            params.extend([like, like, like, like, like])
        if map_name:
            clauses.append("LOWER(map_name) = LOWER(?)")
            params.append(map_name.strip())
        if ext:
            norm_ext = ext.strip().lower()
            if not norm_ext.startswith("."):
                norm_ext = "." + norm_ext
            clauses.append("LOWER(ext) = ?")
            params.append(norm_ext)
        if only_parsed is True:
            clauses.append("parsed = 1")

        sql = "SELECT * FROM demos"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY mtime DESC, filename ASC"

        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
            return [self._row_to_demo(r) for r in rows]

    def delete_demo(self, demo_id: Union[int, str]) -> bool:
        did = _to_int_id(demo_id)
        if did is None:
            return False
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM demos WHERE id = ?", (did,))
            return cur.rowcount > 0

    # --- Highlights ---

    def get_highlight(self, highlight_id: Union[int, str]) -> Optional[Dict[str, Any]]:
        hid = _to_int_id(highlight_id)
        if hid is None:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM highlights WHERE id = ?", (hid,)).fetchone()
            return self._row_to_highlight(row) if row else None

    def list_highlights(
        self,
        player: Optional[str] = None,
        category: Optional[str] = None,
        map_name: Optional[str] = None,
        min_score: Optional[int] = None,
        weapon: Optional[str] = None,
        demo_id: Optional[Union[int, str]] = None,
    ) -> List[Dict[str, Any]]:
        clauses: List[str] = []
        params: List[Any] = []

        if player:
            clauses.append("(LOWER(player_name) LIKE LOWER(?) OR player_steamid = ?)")
            p_clean = player.strip()
            params.extend([f"%{p_clean}%", p_clean])
        if category:
            cat = category.strip().upper()
            if cat in ("5K/ACE", "ACE", "5K"):
                clauses.append("UPPER(category) IN ('5K', 'ACE', '5K/ACE')")
            elif "CLUTCH" in cat or "残局" in category:
                clauses.append("UPPER(category) = 'CLUTCH'")
            elif "STYLE" in cat or "花式" in category:
                clauses.append("UPPER(category) = 'STYLE'")
            else:
                clauses.append("UPPER(category) = ?")
                params.append(cat)
        if map_name:
            clauses.append("LOWER(map_name) = LOWER(?)")
            params.append(map_name.strip())
        if min_score is not None:
            clauses.append("score >= ?")
            params.append(int(min_score))
        did = _to_int_id(demo_id)
        if did is not None:
            clauses.append("demo_id = ?")
            params.append(did)

        sql = "SELECT * FROM highlights"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        sql += " ORDER BY score DESC, kill_count DESC, round_num ASC"

        with self._lock, self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
            items = [self._row_to_highlight(r) for r in rows]

        if weapon:
            w_lower = weapon.strip().lower()
            items = [
                h for h in items
                if any(w_lower in w.lower() for w in h.get("weapons", []))
                or any(w_lower in str(k.get("weapon", "")).lower() for k in h.get("kills", []))
            ]
        return items

    # --- Clip Queue ---

    def list_clips(self, clip_ids: Optional[List[Union[int, str]]] = None) -> List[Dict[str, Any]]:
        with self._lock, self._connect() as conn:
            if clip_ids:
                int_ids = [cid for cid in (_to_int_id(x) for x in clip_ids) if cid is not None]
                if not int_ids:
                    return []
                placeholders = ",".join("?" for _ in int_ids)
                rows = conn.execute(
                    f"SELECT * FROM clips WHERE clip_id IN ({placeholders}) ORDER BY order_index ASC, created_at ASC",
                    int_ids,
                ).fetchall()
                by_id = {int(r["clip_id"]): self._row_to_clip(r) for r in rows}
                return [by_id[cid] for cid in int_ids if cid in by_id]
            rows = conn.execute(
                "SELECT * FROM clips ORDER BY order_index ASC, created_at ASC"
            ).fetchall()
            return [self._row_to_clip(r) for r in rows]

    def get_clip(self, clip_id: Union[int, str]) -> Optional[Dict[str, Any]]:
        cid = _to_int_id(clip_id)
        if cid is None:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM clips WHERE clip_id = ?", (cid,)).fetchone()
            return self._row_to_clip(row) if row else None

    def add_clip(self, payload: Dict[str, Any]) -> Dict[str, Any]:
        """Add a highlight (or custom clip) to the fragmovie clip queue."""
        base: Dict[str, Any] = {}
        hid = _to_int_id(payload.get("highlight_id") or payload.get("id"))
        if hid is not None:
            found = self.get_highlight(hid)
            if found:
                base.update(found)

        for k in (
            "demo_id", "demo_filename", "demo_path", "map_name", "round_num",
            "player_steamid", "player_name", "title", "category", "tags",
            "weapons", "kill_count", "hs_count", "score", "start_tick",
            "end_tick", "first_kill_tick", "last_kill_tick", "duration_sec", "kills",
        ):
            if k not in payload:
                continue
            val = payload[k]
            if val is not None and (val != "" or k not in base) and (val != [] or k not in base):
                base[k] = val

        did = _to_int_id(base.get("demo_id")) or 0
        if did and (not base.get("demo_path") or not base.get("demo_filename")):
            demo = self.get_demo(did)
            if demo:
                base.setdefault("demo_filename", demo["filename"])
                base.setdefault("demo_path", demo["path"])
                if not base.get("map_name"):
                    base["map_name"] = demo["map_name"]

        start_tick = int(base.get("start_tick") or 0)
        end_tick = int(base.get("end_tick") or start_tick)
        first_kill_tick = int(base.get("first_kill_tick") or start_tick)
        last_kill_tick = int(base.get("last_kill_tick") or end_tick)
        pre_roll = float(payload.get("pre_roll_sec", 4.0))
        post_roll = float(payload.get("post_roll_sec", 2.5))
        custom_start = payload.get("custom_start_tick")
        custom_end = payload.get("custom_end_tick")

        eff_start = int(custom_start) if custom_start is not None else start_tick
        eff_end = int(custom_end) if custom_end is not None else end_tick
        duration_sec = float(
            base.get("duration_sec")
            or round(max(1.0, (eff_end - eff_start) / 64.0), 2)
        )

        with self._lock, self._connect() as conn:
            max_order = conn.execute("SELECT COALESCE(MAX(order_index), -1) FROM clips").fetchone()[0]
            order_index = int(max_order) + 1
            cur = conn.execute(
                """
                INSERT INTO clips (
                    highlight_id, demo_id, demo_filename, demo_path, map_name,
                    round_num, player_steamid, player_name, title, category,
                    tags_json, weapons_json, kill_count, hs_count, score,
                    start_tick, end_tick, first_kill_tick, last_kill_tick, duration_sec,
                    kills_json, order_index, pre_roll_sec, post_roll_sec, note,
                    custom_start_tick, custom_end_tick, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    int(hid or 0),
                    did,
                    str(base.get("demo_filename") or ""),
                    str(base.get("demo_path") or ""),
                    str(base.get("map_name") or ""),
                    int(base.get("round_num") or 0),
                    str(base.get("player_steamid") or ""),
                    str(base.get("player_name") or ""),
                    str(base.get("title") or f"高光片段 R{int(base.get('round_num') or 0)}"),
                    str(base.get("category") or "STYLE"),
                    json.dumps(base.get("tags") or [], ensure_ascii=False),
                    json.dumps(base.get("weapons") or [], ensure_ascii=False),
                    int(base.get("kill_count") or 0),
                    int(base.get("hs_count") or 0),
                    int(base.get("score") or 70),
                    start_tick,
                    end_tick,
                    first_kill_tick,
                    last_kill_tick,
                    duration_sec,
                    json.dumps(base.get("kills") or [], ensure_ascii=False),
                    order_index,
                    pre_roll,
                    post_roll,
                    str(payload.get("note") or ""),
                    int(custom_start) if custom_start is not None else None,
                    int(custom_end) if custom_end is not None else None,
                    time.time(),
                ),
            )
            clip_id = int(cur.lastrowid)
            row = conn.execute("SELECT * FROM clips WHERE clip_id = ?", (clip_id,)).fetchone()
            return self._row_to_clip(row)

    def update_clip(self, clip_id: Union[int, str], updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        cid = _to_int_id(clip_id)
        if cid is None:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute("SELECT * FROM clips WHERE clip_id = ?", (cid,)).fetchone()
            if not row:
                return None

            title = updates["title"] if updates.get("title") is not None else row["title"]
            pre_roll = float(updates["pre_roll_sec"]) if updates.get("pre_roll_sec") is not None else float(row["pre_roll_sec"])
            post_roll = float(updates["post_roll_sec"]) if updates.get("post_roll_sec") is not None else float(row["post_roll_sec"])
            note = str(updates["note"]) if updates.get("note") is not None else str(row["note"] or "")

            custom_start = updates["custom_start_tick"] if "custom_start_tick" in updates else row["custom_start_tick"]
            custom_end = updates["custom_end_tick"] if "custom_end_tick" in updates else row["custom_end_tick"]

            first_k = int(row["first_kill_tick"] or row["start_tick"] or 0)
            last_k = int(row["last_kill_tick"] or row["end_tick"] or first_k)
            if updates.get("pre_roll_sec") is not None and updates.get("custom_start_tick") is None and first_k > 0:
                custom_start = max(0, int(first_k - pre_roll * 64))
            if updates.get("post_roll_sec") is not None and updates.get("custom_end_tick") is None and last_k > 0:
                custom_end = int(last_k + post_roll * 64)

            eff_start = int(custom_start) if custom_start is not None else int(row["start_tick"] or 0)
            eff_end = int(custom_end) if custom_end is not None else int(row["end_tick"] or eff_start)
            duration_sec = round(max(1.0, (eff_end - eff_start) / 64.0), 2)

            conn.execute(
                """
                UPDATE clips SET
                    title = ?, pre_roll_sec = ?, post_roll_sec = ?, note = ?,
                    custom_start_tick = ?, custom_end_tick = ?, duration_sec = ?
                WHERE clip_id = ?
                """,
                (title, pre_roll, post_roll, note, custom_start, custom_end, duration_sec, cid),
            )
            updated = conn.execute("SELECT * FROM clips WHERE clip_id = ?", (cid,)).fetchone()
            return self._row_to_clip(updated)

    def delete_clip(self, clip_id: Union[int, str]) -> bool:
        cid = _to_int_id(clip_id)
        if cid is None:
            return False
        with self._lock, self._connect() as conn:
            cur = conn.execute("DELETE FROM clips WHERE clip_id = ?", (cid,))
            return cur.rowcount > 0

    def reorder_clips(self, clip_ids: List[Union[int, str]]) -> List[Dict[str, Any]]:
        req_ids = [cid for cid in (_to_int_id(x) for x in clip_ids) if cid is not None]
        with self._lock, self._connect() as conn:
            existing_rows = conn.execute(
                "SELECT clip_id FROM clips ORDER BY order_index ASC, created_at ASC"
            ).fetchall()
            existing_ids = [int(r["clip_id"]) for r in existing_rows]
            ordered = [cid for cid in req_ids if cid in existing_ids]
            for cid in existing_ids:
                if cid not in ordered:
                    ordered.append(cid)
            for idx, cid in enumerate(ordered):
                conn.execute("UPDATE clips SET order_index = ? WHERE clip_id = ?", (idx, cid))
        return self.list_clips()

    # --- Match Review Cache ---

    def get_review_cache(
        self,
        demo_id: Union[int, str],
        steamid: str,
        file_mtime: float,
        file_size: int,
    ) -> Optional[Dict[str, Any]]:
        did = _to_int_id(demo_id)
        if did is None:
            return None
        key_sid = str(steamid or "").strip()
        with self._lock, self._connect() as conn:
            row = conn.execute(
                """
                SELECT file_mtime, file_size, payload_json
                FROM review_cache
                WHERE demo_id = ? AND steamid = ?
                """,
                (did, key_sid),
            ).fetchone()
            if not row:
                return None
            if (
                abs(float(row["file_mtime"]) - float(file_mtime)) > 1e-3
                or int(row["file_size"]) != int(file_size)
            ):
                return None
            try:
                return json.loads(row["payload_json"])
            except Exception:
                return None

    def save_review_cache(
        self,
        demo_id: Union[int, str],
        steamid: str,
        file_mtime: float,
        file_size: int,
        payload: Dict[str, Any],
    ) -> None:
        did = _to_int_id(demo_id)
        if did is None:
            return
        key_sid = str(steamid or "").strip()
        blob = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO review_cache (demo_id, steamid, file_mtime, file_size, payload_json, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(demo_id, steamid) DO UPDATE SET
                    file_mtime = excluded.file_mtime,
                    file_size = excluded.file_size,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (did, key_sid, float(file_mtime), int(file_size), blob, time.time()),
            )

    # --- T-Side Role & Lurker Analysis Cache ---

    def get_t_side_cache(
        self,
        demo_id: Union[int, str],
        file_mtime: float,
        file_size: int,
    ) -> Optional[Dict[str, Any]]:
        did = _to_int_id(demo_id)
        if did is None:
            return None
        with self._lock, self._connect() as conn:
            row = conn.execute(
                "SELECT file_mtime, file_size, payload_json FROM t_side_cache WHERE demo_id = ?",
                (did,),
            ).fetchone()
            if not row:
                return None
            if (
                abs(float(row["file_mtime"]) - float(file_mtime)) > 1e-3
                or int(row["file_size"]) != int(file_size)
            ):
                return None
            try:
                return json.loads(row["payload_json"])
            except Exception:
                return None

    def save_t_side_cache(
        self,
        demo_id: Union[int, str],
        file_mtime: float,
        file_size: int,
        payload: Dict[str, Any],
    ) -> None:
        did = _to_int_id(demo_id)
        if did is None:
            return
        blob = json.dumps(payload, ensure_ascii=False, allow_nan=False)
        with self._lock, self._connect() as conn:
            conn.execute(
                """
                INSERT INTO t_side_cache (demo_id, file_mtime, file_size, payload_json, updated_at)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(demo_id) DO UPDATE SET
                    file_mtime = excluded.file_mtime,
                    file_size = excluded.file_size,
                    payload_json = excluded.payload_json,
                    updated_at = excluded.updated_at
                """,
                (did, float(file_mtime), int(file_size), blob, time.time()),
            )
