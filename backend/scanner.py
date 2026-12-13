"""Windows disk scanner, Steam/CS2 folder discovery, and fast binary header peek."""

from __future__ import annotations

import ctypes
import os
import re
import shutil
import string
import struct
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Optional, Set, Tuple

from backend.archive import is_archive_demo_path, peek_archive_demo_bytes

try:
    import winreg
except ImportError:  # pragma: no cover - non-Windows fallback
    winreg = None  # type: ignore

SKIP_DIR_NAMES: Set[str] = {
    "windows",
    "$recycle.bin",
    "system volume information",
    "programdata",
    "node_modules",
    ".git",
    "winsxs",
    "msocache",
    "recovery",
    "perflogs",
    "__pycache__",
    ".venv",
    "venv",
    "appdata\\local\\temp",
    "config.msi",
    "$windows.~bt",
    "$windows.~ws",
}

SKIP_PATH_SUBSTRINGS: Tuple[str, ...] = (
    "\\windows\\winsxs",
    "\\appdata\\local\\temp",
    "\\appdata\\local\\microsoft\\windows\\inetcache",
    "\\appdata\\local\\packages",
    "\\$recycle.bin",
)


# ---------------------------------------------------------------------------
# Fast Binary Header Peek (Source 2 PBDEMS2 protobuf + Source 1 HL2DEMO)
# ---------------------------------------------------------------------------

def _read_varint(buf: bytes, pos: int) -> Tuple[int, int]:
    """Decode unsigned protobuf varint starting at pos. Returns (value, new_pos)."""
    result = 0
    shift = 0
    length = len(buf)
    while pos < length and shift < 64:
        b = buf[pos]
        pos += 1
        result |= (b & 0x7F) << shift
        if not (b & 0x80):
            return result, pos
        shift += 7
    raise ValueError("Truncated varint")


def _parse_cdemo_file_header_protobuf(payload: bytes) -> Dict[str, Any]:
    """Parse Source 2 CDemoFileHeader protobuf wire fields without generated pb2."""
    fields: Dict[str, Any] = {
        "demo_file_stamp": "",
        "network_protocol": 0,
        "server_name": "",
        "client_name": "",
        "map_name": "",
        "game_directory": "",
        "build_num": 0,
    }
    pos = 0
    end = len(payload)
    while pos < end:
        try:
            tag, pos = _read_varint(payload, pos)
        except ValueError:
            break
        field_num = tag >> 3
        wire_type = tag & 0x07

        if wire_type == 0:  # varint
            try:
                val, pos = _read_varint(payload, pos)
            except ValueError:
                break
            if field_num == 2:
                fields["network_protocol"] = val
            elif field_num == 13:
                fields["build_num"] = val
        elif wire_type == 1:  # 64-bit
            pos += 8
        elif wire_type == 2:  # length-delimited
            try:
                length, pos = _read_varint(payload, pos)
            except ValueError:
                break
            if pos + length > end:
                break
            raw = payload[pos : pos + length]
            pos += length
            if field_num in (1, 3, 4, 5, 6):
                text = raw.decode("utf-8", errors="ignore").strip("\x00").strip()
                if field_num == 1:
                    fields["demo_file_stamp"] = text
                elif field_num == 3:
                    fields["server_name"] = text
                elif field_num == 4:
                    fields["client_name"] = text
                elif field_num == 5:
                    fields["map_name"] = text
                elif field_num == 6:
                    fields["game_directory"] = text
        elif wire_type == 5:  # 32-bit
            pos += 4
        else:
            break
    return fields


def peek_demo_header_bytes(head: bytes) -> Dict[str, Any]:
    """Parse Source 2 (PBDEMS2) or Source 1 (HL2DEMO) header fields from raw leading bytes."""
    result: Dict[str, Any] = {
        "engine": "unknown",
        "map_name": "",
        "server_name": "",
        "client_name": "",
        "duration_sec": 0.0,
        "tickrate": 64,
        "total_ticks": 0,
    }

    if len(head) < 8:
        return result

    magic = head[:8]

    # Source 2 CS2 demo: "PBDEMS2\x00"
    if magic == b"PBDEMS2\x00":
        result["engine"] = "source2"
        # Bytes 8..16 are two uint32 offsets (fileinfo_offset, spawngroups_offset)
        pos = 16
        parsed_header: Optional[Dict[str, Any]] = None

        # Standard Source 2 packet framing: varint cmd, varint tick, varint size, bytes[size]
        # DEM_FileHeader has cmd_id == 1 (uncompressed)
        if pos < len(head):
            try:
                scan_pos = pos
                for _ in range(8):
                    if scan_pos >= len(head):
                        break
                    cmd, scan_pos = _read_varint(head, scan_pos)
                    _tick, scan_pos = _read_varint(head, scan_pos)
                    size, scan_pos = _read_varint(head, scan_pos)
                    cmd_id = cmd & ~0x40
                    is_compressed = bool(cmd & 0x40)
                    if size <= 0 or scan_pos + size > len(head):
                        break
                    payload = head[scan_pos : scan_pos + size]
                    scan_pos += size
                    if cmd_id == 1 and not is_compressed:
                        parsed_header = _parse_cdemo_file_header_protobuf(payload)
                        break
            except ValueError:
                parsed_header = None

        # Fallback: some synthetic files may place raw CDemoFileHeader right at offset 16
        if not parsed_header or (
            not parsed_header.get("map_name")
            and not parsed_header.get("server_name")
            and not parsed_header.get("client_name")
        ):
            if len(head) > 16:
                alt = _parse_cdemo_file_header_protobuf(head[16 : min(len(head), 4096)])
                if alt.get("map_name") or alt.get("server_name") or alt.get("client_name"):
                    parsed_header = alt

        if parsed_header:
            result["map_name"] = parsed_header.get("map_name", "")
            result["server_name"] = parsed_header.get("server_name", "")
            result["client_name"] = parsed_header.get("client_name", "")
        return result

    # Source 1 HL2 / CS:GO demo: "HL2DEMO\x00"
    if magic == b"HL2DEMO\x00":
        result["engine"] = "source1"
        if len(head) >= 796:
            result["server_name"] = head[16:276].split(b"\x00", 1)[0].decode("utf-8", errors="ignore").strip()
            result["client_name"] = head[276:536].split(b"\x00", 1)[0].decode("utf-8", errors="ignore").strip()
            result["map_name"] = head[536:796].split(b"\x00", 1)[0].decode("utf-8", errors="ignore").strip()
        if len(head) >= 1068:
            try:
                playback_time, playback_ticks = struct.unpack("<fi", head[1056:1064])
                if playback_time > 0:
                    result["duration_sec"] = round(float(playback_time), 2)
                if playback_ticks > 0:
                    result["total_ticks"] = int(playback_ticks)
                    if playback_time > 0:
                        est = round(playback_ticks / playback_time)
                        if 16 <= est <= 256:
                            result["tickrate"] = 128 if est >= 96 else 64
            except struct.error:
                pass
        return result

    return result


def peek_demo_header(file_path: str) -> Dict[str, Any]:
    """Ultra-fast binary header peek supporting raw .dem/.demo AND compressed .zip/.gz/.bz2 demos."""
    if is_archive_demo_path(file_path):
        peeked = peek_archive_demo_bytes(file_path, max_bytes=65536)
        if peeked is None:
            return peek_demo_header_bytes(b"")
        head, _inner_name = peeked
        return peek_demo_header_bytes(head)

    try:
        with open(file_path, "rb") as f:
            head = f.read(65536)
    except OSError:
        return peek_demo_header_bytes(b"")

    return peek_demo_header_bytes(head)


# ---------------------------------------------------------------------------
# Drive Enumeration & Steam/CS2 Suggested Paths
# ---------------------------------------------------------------------------

def _get_volume_label(drive_root: str) -> str:
    """Read Windows volume label via GetVolumeInformationW."""
    if os.name != "nt":
        return ""
    try:
        vol_buf = ctypes.create_unicode_buffer(261)
        fs_buf = ctypes.create_unicode_buffer(261)
        ok = ctypes.windll.kernel32.GetVolumeInformationW(
            ctypes.c_wchar_p(drive_root),
            vol_buf,
            len(vol_buf),
            None,
            None,
            None,
            fs_buf,
            len(fs_buf),
        )
        if ok and vol_buf.value:
            return vol_buf.value
    except Exception:
        pass
    return ""


def list_drives() -> List[Dict[str, Any]]:
    """Enumerate Windows logical drives with label and free/total GB."""
    drives: List[Dict[str, Any]] = []
    if os.name == "nt":
        try:
            bitmask = ctypes.windll.kernel32.GetLogicalDrives()
            letters = [
                f"{letter}:\\"
                for idx, letter in enumerate(string.ascii_uppercase)
                if bitmask & (1 << idx)
            ]
        except Exception:
            letters = [f"{letter}:\\" for letter in string.ascii_uppercase if os.path.exists(f"{letter}:\\")]
    else:
        letters = ["/"]

    for root in letters:
        try:
            usage = shutil.disk_usage(root)
            total_gb = round(usage.total / (1024 ** 3), 2)
            free_gb = round(usage.free / (1024 ** 3), 2)
            vol_label = _get_volume_label(root)
            letter_only = root.rstrip("\\")
            label = f"{vol_label} ({letter_only})" if vol_label else f"本地磁盘 ({letter_only})"
            drives.append(
                {
                    "path": root,
                    "label": label,
                    "free_gb": free_gb,
                    "total_gb": total_gb,
                }
            )
        except OSError:
            continue
    return drives


def find_steam_roots() -> List[Path]:
    """Detect Steam installation path and all SteamLibrary folders from registry & VDF."""
    roots: List[Path] = []
    seen: Set[str] = set()

    def _add(p: Path) -> None:
        key = os.path.normcase(str(p))
        if key not in seen:
            seen.add(key)
            roots.append(p)

    # 1. Registry HKCU\Software\Valve\Steam
    if winreg is not None:
        for hive, subkey, value_name in (
            (winreg.HKEY_CURRENT_USER, r"Software\Valve\Steam", "SteamPath"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\WOW6432Node\Valve\Steam", "InstallPath"),
            (winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Valve\Steam", "InstallPath"),
        ):
            try:
                with winreg.OpenKey(hive, subkey) as k:
                    val, _ = winreg.QueryValueEx(k, value_name)
                    if val:
                        _add(Path(str(val).replace("/", "\\")))
            except OSError:
                continue

    # 2. Common default Steam paths across existing drives
    for drive in list_drives():
        d_root = Path(drive["path"])
        for rel in (
            "Program Files (x86)\\Steam",
            "Program Files\\Steam",
            "Steam",
            "SteamLibrary",
            "Games\\Steam",
            "Games\\SteamLibrary",
        ):
            cand = d_root / rel
            if cand.exists():
                _add(cand)

    # 3. Parse libraryfolders.vdf for additional Steam libraries
    for base in list(roots):
        vdf_path = base / "steamapps" / "libraryfolders.vdf"
        if vdf_path.is_file():
            try:
                content = vdf_path.read_text(encoding="utf-8", errors="ignore")
                for match in re.finditer(r'"path"\s+"([^"]+)"', content):
                    raw = match.group(1).replace("\\\\", "\\")
                    _add(Path(raw))
            except OSError:
                continue

    return roots


def get_suggested_paths() -> List[Dict[str, Any]]:
    """Return quick-scan suggested folders: Steam CS2 replays, Downloads, Desktop."""
    suggestions: List[Dict[str, Any]] = []
    seen: Set[str] = set()

    def _add(label: str, path_obj: Path) -> None:
        path_str = str(path_obj)
        norm = os.path.normcase(os.path.abspath(path_str))
        if norm in seen:
            return
        seen.add(norm)
        suggestions.append(
            {
                "label": label,
                "path": path_str,
                "exists": path_obj.exists() and path_obj.is_dir(),
            }
        )

    steam_roots = find_steam_roots()
    cs2_found = False
    for idx, root in enumerate(steam_roots):
        replays = root / "steamapps" / "common" / "Counter-Strike Global Offensive" / "game" / "csgo" / "replays"
        csgo_dir = root / "steamapps" / "common" / "Counter-Strike Global Offensive" / "game" / "csgo"
        suffix = f" ({root.drive})" if idx > 0 and root.drive else ""
        if replays.exists():
            cs2_found = True
            _add(f"CS2 官方回放目录 (replays){suffix}", replays)
        if csgo_dir.exists():
            cs2_found = True
            _add(f"CS2 录像目录 (game\\csgo){suffix}", csgo_dir)

    if not cs2_found:
        default_replays = Path(r"C:\Program Files (x86)\Steam\steamapps\common\Counter-Strike Global Offensive\game\csgo\replays")
        _add("CS2 官方回放目录", default_replays)

    # Third-party CS2 competitive platforms (完美世界竞技平台 Wmpvp, 5E, FACEIT)
    home = Path.home()
    appdata = Path(os.environ.get("APPDATA") or (home / "AppData" / "Roaming"))
    local_appdata = Path(os.environ.get("LOCALAPPDATA") or (home / "AppData" / "Local"))

    wmpvp_roaming = appdata / "Wmpvp" / "demo"
    _add("完美世界竞技平台 (Wmpvp)", wmpvp_roaming)
    wmpvp_local = local_appdata / "Wmpvp" / "demo"
    if wmpvp_local.exists():
        _add("完美平台本地目录 (Wmpvp Local)", wmpvp_local)

    for label, cand in (
        ("5E 对战平台 Demo", appdata / "5EClient" / "demo"),
        ("5E 对战平台 Demo", local_appdata / "5EClient" / "demo"),
        ("FACEIT Demo", home / "Downloads" / "FACEIT"),
    ):
        if cand.exists():
            _add(label, cand)

    _add("下载文件夹 (Downloads)", home / "Downloads")
    _add("桌面 (Desktop)", home / "Desktop")
    _add("文档 (Documents)", home / "Documents")

    return suggestions


# ---------------------------------------------------------------------------
# Multi-threaded Background Disk Scanner
# ---------------------------------------------------------------------------

def _should_skip_dir(
    entry_name: str,
    full_path: str,
    skip_system_dirs: bool,
    scan_root: str = "",
) -> bool:
    if not skip_system_dirs:
        return False
    low_name = entry_name.lower()
    # Never skip known CS2 demo platform folders
    if low_name in ("wmpvp", "5eclient", "5earena", "b5csgo", "faceit"):
        return False
    if low_name in SKIP_DIR_NAMES:
        return True
    # Only match path substrings against the portion *below* the explicitly requested scan_root
    # so scanning inside %TEMP% (e.g. pytest tmp_path) never skips subdirectories.
    target = full_path
    if scan_root:
        try:
            rel = os.path.relpath(full_path, scan_root)
            target = "\\" + rel.lstrip("\\/")
        except ValueError:
            target = full_path
    low_target = target.lower()
    for substr in SKIP_PATH_SUBSTRINGS:
        if substr in low_target:
            return True
    return False


def scan_directories_sync(
    paths: Iterable[str],
    extensions: Iterable[str] = (".dem", ".demo", ".zip"),
    skip_system_dirs: bool = True,
    cancel_event: Optional[threading.Event] = None,
    on_progress: Optional[Callable[[int, int, str], None]] = None,
    on_found: Optional[Callable[[Dict[str, Any]], None]] = None,
    max_workers: int = 4,
) -> List[Dict[str, Any]]:
    """Multi-threaded recursive scanner finding .dem/.demo (and demo-containing .zip/.gz/.bz2) with fast header peek."""
    norm_exts: Set[str] = set()
    for ext in extensions:
        e = ext.strip().lower()
        if not e:
            continue
        if not e.startswith("."):
            e = "." + e
        norm_exts.add(e)
    if not norm_exts:
        norm_exts = {".dem", ".demo", ".zip"}

    valid_roots = [os.path.abspath(p) for p in paths if p and os.path.exists(p)]
    if not valid_roots:
        return []

    found_items: List[Dict[str, Any]] = []
    seen_files: Set[str] = set()
    state_lock = threading.Lock()
    scanned_dirs = 0
    found_count = 0

    def _process_file(file_path: str, file_name: str, ext: str) -> None:
        nonlocal found_count
        norm_key = os.path.normcase(os.path.abspath(file_path))
        with state_lock:
            if norm_key in seen_files:
                return
            seen_files.add(norm_key)

        try:
            st = os.stat(file_path)
        except OSError:
            return

        if is_archive_demo_path(file_path):
            peeked = peek_archive_demo_bytes(file_path, max_bytes=65536)
            if peeked is None:
                # Regular non-demo .zip/.gz/.bz2 archive: skip silently!
                return
            head, _inner_name = peeked
            header = peek_demo_header_bytes(head)
        else:
            header = peek_demo_header(file_path)
        item = {
            "path": os.path.abspath(file_path),
            "filename": file_name,
            "ext": ext,
            "size_bytes": int(st.st_size),
            "mtime": float(st.st_mtime),
            **header,
        }
        with state_lock:
            found_items.append(item)
            found_count += 1
            cur_dirs = scanned_dirs
            cur_found = found_count

        if on_found:
            on_found(item)
        if on_progress:
            on_progress(cur_dirs, cur_found, file_path)

    def _walk_subtree(start_dir: str, scan_root: str) -> None:
        nonlocal scanned_dirs
        stack = [start_dir]
        local_tick = 0
        while stack:
            if cancel_event and cancel_event.is_set():
                return
            current = stack.pop()
            with state_lock:
                scanned_dirs += 1
                cur_dirs = scanned_dirs
                cur_found = found_count
            local_tick += 1
            if on_progress and (local_tick == 1 or local_tick % 12 == 0):
                on_progress(cur_dirs, cur_found, current)

            try:
                with os.scandir(current) as it:
                    for entry in it:
                        if cancel_event and cancel_event.is_set():
                            return
                        try:
                            if entry.is_symlink():
                                continue
                            if entry.is_dir(follow_symlinks=False):
                                if not _should_skip_dir(entry.name, entry.path, skip_system_dirs, scan_root):
                                    stack.append(entry.path)
                            elif entry.is_file(follow_symlinks=False):
                                _, ext = os.path.splitext(entry.name)
                                low_ext = ext.lower()
                                if low_ext in norm_exts:
                                    _process_file(entry.path, entry.name, low_ext)
                        except OSError:
                            continue
            except OSError:
                continue

    # Split top-level directories across worker threads for fast multi-core I/O
    work_dirs: List[Tuple[str, str]] = []
    for root in valid_roots:
        if cancel_event and cancel_event.is_set():
            break
        if os.path.isfile(root):
            fname = os.path.basename(root)
            _, ext = os.path.splitext(fname)
            if ext.lower() in norm_exts:
                _process_file(root, fname, ext.lower())
            continue

        with state_lock:
            scanned_dirs += 1
            cur_dirs = scanned_dirs
            cur_found = found_count
        if on_progress:
            on_progress(cur_dirs, cur_found, root)

        try:
            with os.scandir(root) as it:
                for entry in it:
                    if cancel_event and cancel_event.is_set():
                        break
                    try:
                        if entry.is_symlink():
                            continue
                        if entry.is_dir(follow_symlinks=False):
                            if not _should_skip_dir(entry.name, entry.path, skip_system_dirs, root):
                                work_dirs.append((entry.path, root))
                        elif entry.is_file(follow_symlinks=False):
                            _, ext = os.path.splitext(entry.name)
                            low_ext = ext.lower()
                            if low_ext in norm_exts:
                                _process_file(entry.path, entry.name, low_ext)
                    except OSError:
                        continue
        except OSError:
            continue

    if work_dirs and not (cancel_event and cancel_event.is_set()):
        workers = max(1, min(max_workers, len(work_dirs)))
        with ThreadPoolExecutor(max_workers=workers) as pool:
            futures = [pool.submit(_walk_subtree, d, r) for d, r in work_dirs]
            for fut in futures:
                fut.result()

    if on_progress:
        with state_lock:
            on_progress(scanned_dirs, found_count, "")

    return found_items


@dataclass
class ScanJob:
    job_id: str
    status: str = "pending"
    scanned_dirs: int = 0
    found_count: int = 0
    current_path: str = ""
    error: Optional[str] = None
    cancel_event: threading.Event = field(default_factory=threading.Event)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "job_id": self.job_id,
            "status": self.status,
            "scanned_dirs": self.scanned_dirs,
            "found_count": self.found_count,
            "current_path": self.current_path,
            "error": self.error,
        }


class ScanManager:
    """Manages asynchronous disk scan jobs with live progress and cancellation."""

    def __init__(self, on_demo_found: Callable[[Dict[str, Any]], Any]) -> None:
        self._on_demo_found = on_demo_found
        self._jobs: Dict[str, ScanJob] = {}
        self._lock = threading.Lock()

    def start_scan(
        self,
        paths: List[str],
        extensions: Optional[List[str]] = None,
        skip_system_dirs: bool = True,
    ) -> str:
        job_id = uuid.uuid4().hex[:12]
        job = ScanJob(job_id=job_id, status="running")
        with self._lock:
            self._jobs[job_id] = job

        exts = extensions if extensions else [".dem", ".demo", ".zip"]

        def _worker() -> None:
            try:
                def _progress(dirs: int, found: int, cur_path: str) -> None:
                    job.scanned_dirs = dirs
                    job.found_count = found
                    if cur_path:
                        job.current_path = cur_path

                def _found(item: Dict[str, Any]) -> None:
                    self._on_demo_found(item)

                scan_directories_sync(
                    paths=paths,
                    extensions=exts,
                    skip_system_dirs=skip_system_dirs,
                    cancel_event=job.cancel_event,
                    on_progress=_progress,
                    on_found=_found,
                )
                if job.cancel_event.is_set():
                    job.status = "cancelled"
                else:
                    job.status = "completed"
                    job.current_path = ""
            except Exception as exc:
                job.status = "error"
                job.error = str(exc)

        t = threading.Thread(target=_worker, name=f"scan-{job_id}", daemon=True)
        t.start()
        return job_id

    def get_status(self, job_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            job = self._jobs.get(job_id)
            return job.to_dict() if job else None

    def cancel_scan(self, job_id: str) -> bool:
        with self._lock:
            job = self._jobs.get(job_id)
            if not job:
                return False
            job.cancel_event.set()
            if job.status in ("pending", "running"):
                job.status = "cancelled"
            return True
