"""Archive inspection and transparent extraction cache for compressed CS2 demos (.zip, .gz, .bz2)."""

from __future__ import annotations

import bz2
import gzip
import hashlib
import os
import shutil
import threading
import zipfile
from pathlib import Path
from typing import Optional, Tuple

ARCHIVE_EXTENSIONS = (".zip", ".gz", ".bz2")
DEMO_INNER_EXTENSIONS = (".dem", ".demo")

_extract_locks_guard = threading.Lock()
_extract_locks: dict[str, threading.Lock] = {}


def is_archive_demo_path(file_path: str) -> bool:
    """Return True if path has a supported compressed archive extension."""
    low = (file_path or "").lower()
    return low.endswith(ARCHIVE_EXTENSIONS)


def get_extracted_cache_dir() -> Path:
    """Resolve cache folder for transparently extracted .dem files."""
    env_dir = os.environ.get("CS2_STUDIO_CACHE_DIR")
    if env_dir:
        p = Path(env_dir)
        p.mkdir(parents=True, exist_ok=True)
        return p
    local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    cache_dir = Path(local_app_data) / "CS2DemoStudio" / "extracted_cache"
    cache_dir.mkdir(parents=True, exist_ok=True)
    return cache_dir


def _find_zip_demo_member(zf: zipfile.ZipFile) -> Optional[zipfile.ZipInfo]:
    """Return the largest .dem/.demo entry inside a ZIP archive, or None if not a demo zip."""
    best: Optional[zipfile.ZipInfo] = None
    for info in zf.infolist():
        if info.is_dir():
            continue
        low_name = info.filename.lower()
        if low_name.endswith(DEMO_INNER_EXTENSIONS):
            if best is None or info.file_size > best.file_size:
                best = info
    return best


def peek_archive_demo_bytes(file_path: str, max_bytes: int = 65536) -> Optional[Tuple[bytes, str]]:
    """
    Peek first `max_bytes` of a demo inside a `.zip`, `.gz`, or `.bz2` archive without extracting it.
    Returns `(head_bytes, inner_name)` if this archive contains a CS2/CS:GO demo, or `None` if not.
    """
    low = file_path.lower()
    if low.endswith(".zip"):
        try:
            with zipfile.ZipFile(file_path, "r") as zf:
                member = _find_zip_demo_member(zf)
                if member is None:
                    return None
                with zf.open(member, "r") as fp:
                    head = fp.read(max_bytes)
                return head, os.path.basename(member.filename)
        except (zipfile.BadZipFile, OSError, RuntimeError, KeyError):
            return None

    if low.endswith(".gz"):
        # Accept *.dem.gz / *.demo.gz or verify magic PBDEMS2 / HL2DEMO
        looks_like_demo = low.endswith(".dem.gz") or low.endswith(".demo.gz")
        try:
            with gzip.open(file_path, "rb") as fp:
                head = fp.read(max_bytes)
            if not looks_like_demo and head[:8] not in (b"PBDEMS2\x00", b"HL2DEMO\x00"):
                return None
            inner_name = os.path.basename(file_path)[:-3]
            if not inner_name.lower().endswith(DEMO_INNER_EXTENSIONS):
                inner_name += ".dem"
            return head, inner_name
        except (OSError, EOFError, gzip.BadGzipFile):
            return None

    if low.endswith(".bz2"):
        looks_like_demo = low.endswith(".dem.bz2") or low.endswith(".demo.bz2")
        try:
            with bz2.open(file_path, "rb") as fp:
                head = fp.read(max_bytes)
            if not looks_like_demo and head[:8] not in (b"PBDEMS2\x00", b"HL2DEMO\x00"):
                return None
            inner_name = os.path.basename(file_path)[:-4]
            if not inner_name.lower().endswith(DEMO_INNER_EXTENSIONS):
                inner_name += ".dem"
            return head, inner_name
        except (OSError, EOFError):
            return None

    return None


def _get_key_lock(key: str) -> threading.Lock:
    with _extract_locks_guard:
        lk = _extract_locks.get(key)
        if lk is None:
            lk = threading.Lock()
            _extract_locks[key] = lk
        return lk


def _prune_cache_if_needed(cache_dir: Path, max_files: int = 24, max_bytes: int = 4 * 1024 * 1024 * 1024) -> None:
    """Keep extracted_cache bounded by removing oldest .dem files when limits are exceeded."""
    try:
        files = [p for p in cache_dir.iterdir() if p.is_file() and p.suffix.lower() in DEMO_INNER_EXTENSIONS]
        if len(files) <= max_files and sum(f.stat().st_size for f in files) <= max_bytes:
            return
        files.sort(key=lambda p: p.stat().st_mtime)
        total = sum(f.stat().st_size for f in files)
        while files and (len(files) > max_files or total > max_bytes):
            victim = files.pop(0)
            try:
                sz = victim.stat().st_size
                victim.unlink()
                total -= sz
            except OSError:
                continue
    except OSError:
        pass


def resolve_playable_demo_path(file_path: str) -> str:
    """
    Return a direct on-disk `.dem`/`.demo` path usable by `demoparser2` and CS2 `playdemo`.
    - For plain `.dem`/`.demo` files, returns `file_path` untouched.
    - For `.zip`/`.gz`/`.bz2` demo archives (e.g. 完美世界竞技平台 Wmpvp `.zip`), transparently
      extracts & caches the inner `.dem` under `%LOCALAPPDATA%\\CS2DemoStudio\\extracted_cache\\`
      keyed by `(normalized_path, size, mtime)`.
    """
    if not file_path or not is_archive_demo_path(file_path):
        return file_path

    if not os.path.isfile(file_path):
        raise FileNotFoundError(f"压缩包 Demo 文件不存在：{file_path}")

    st = os.stat(file_path)
    norm = os.path.normcase(os.path.abspath(file_path))
    cache_key = hashlib.sha1(f"{norm}|{st.st_size}|{st.st_mtime:.6f}".encode("utf-8", errors="ignore")).hexdigest()[:16]

    cache_dir = get_extracted_cache_dir()
    lock = _get_key_lock(cache_key)

    with lock:
        low = file_path.lower()

        if low.endswith(".zip"):
            try:
                with zipfile.ZipFile(file_path, "r") as zf:
                    member = _find_zip_demo_member(zf)
                    if member is None:
                        raise ValueError("压缩包内未找到 .dem 或 .demo 录像文件")
                    safe_base = "".join(
                        ch if ch.isalnum() or ch in ("_", "-", ".") else "_"
                        for ch in os.path.basename(member.filename)
                    )
                    if not safe_base.lower().endswith(DEMO_INNER_EXTENSIONS):
                        safe_base += ".dem"
                    target = cache_dir / f"{cache_key}_{safe_base}"
                    if target.is_file() and target.stat().st_size == member.file_size and member.file_size > 0:
                        return str(target)

                    tmp_target = cache_dir / f".{cache_key}_{safe_base}.tmp"
                    try:
                        with zf.open(member, "r") as src, open(tmp_target, "wb") as dst:
                            shutil.copyfileobj(src, dst, length=1024 * 1024)
                        os.replace(tmp_target, target)
                    finally:
                        if tmp_target.exists():
                            try:
                                tmp_target.unlink()
                            except OSError:
                                pass
                    _prune_cache_if_needed(cache_dir)
                    return str(target)
            except zipfile.BadZipFile as exc:
                raise ValueError(f"ZIP 压缩包已损坏，无法读取 Demo：{exc}") from exc

        if low.endswith(".gz") or low.endswith(".bz2"):
            stem = os.path.basename(file_path)[:-3] if low.endswith(".gz") else os.path.basename(file_path)[:-4]
            safe_base = "".join(ch if ch.isalnum() or ch in ("_", "-", ".") else "_" for ch in stem)
            if not safe_base.lower().endswith(DEMO_INNER_EXTENSIONS):
                safe_base += ".dem"
            target = cache_dir / f"{cache_key}_{safe_base}"
            if target.is_file() and target.stat().st_size > 0:
                return str(target)

            tmp_target = cache_dir / f".{cache_key}_{safe_base}.tmp"
            opener = gzip.open if low.endswith(".gz") else bz2.open
            try:
                with opener(file_path, "rb") as src, open(tmp_target, "wb") as dst:
                    shutil.copyfileobj(src, dst, length=1024 * 1024)
                os.replace(tmp_target, target)
            except Exception as exc:
                if tmp_target.exists():
                    try:
                        tmp_target.unlink()
                    except OSError:
                        pass
                raise ValueError(f"解压 Demo 压缩包失败：{exc}") from exc
            _prune_cache_if_needed(cache_dir)
            return str(target)

    return file_path
