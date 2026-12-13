"""Export utilities for CS2 recording scripts (.cfg / HLAE), EDL/CSV/JSON timelines, and CS2/Explorer launchers."""

from __future__ import annotations

import csv
import io
import json
import os
import re
import subprocess
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional

from backend.archive import is_archive_demo_path, resolve_playable_demo_path
from backend.scanner import find_steam_roots


def get_exports_dir() -> Path:
    local_app_data = os.environ.get("LOCALAPPDATA") or str(Path.home() / "AppData" / "Local")
    out = Path(local_app_data) / "CS2DemoStudio" / "exports"
    out.mkdir(parents=True, exist_ok=True)
    return out


def find_cs2_exe() -> Optional[str]:
    """Auto-detect installed cs2.exe path across Steam library folders."""
    for root in find_steam_roots():
        cand = root / "steamapps" / "common" / "Counter-Strike Global Offensive" / "game" / "bin" / "win64" / "cs2.exe"
        if cand.is_file():
            return str(cand)
    return None


def _clip_effective_ticks(clip: Dict[str, Any]) -> tuple[int, int]:
    start = clip.get("custom_start_tick")
    end = clip.get("custom_end_tick")
    s_tick = int(start) if start is not None else int(clip.get("start_tick", 0))
    e_tick = int(end) if end is not None else int(clip.get("end_tick", s_tick + 640))
    if e_tick <= s_tick:
        e_tick = s_tick + 640
    return max(0, s_tick), e_tick


def _safe_cfg_name(raw: str) -> str:
    cleaned = re.sub(r"[^a-zA-Z0-9_\-]+", "_", raw or "clip").strip("_")
    return cleaned[:40] or "clip"


def _format_demo_path_for_console(demo_path: str) -> str:
    # CS2 console playdemo cannot directly play .zip/.gz/.bz2; resolve cached .dem if archive exists
    resolved = demo_path or ""
    if resolved and is_archive_demo_path(resolved) and os.path.isfile(resolved):
        try:
            resolved = resolve_playable_demo_path(resolved)
        except Exception:
            pass
    # CS2 console playdemo accepts forward slashes cleanly inside quotes
    return resolved.replace("\\", "/")


def export_cfg(
    clips: List[Dict[str, Any]],
    hide_hud: bool = True,
    xray: bool = False,
    hlae_mode: bool = False,
    fps: int = 120,
    save_to_disk: bool = True,
) -> Dict[str, Any]:
    """Generate a CS2 console / HLAE recording .cfg script for the selected clips."""
    fps = max(30, min(1000, int(fps or 120)))
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    filename = f"fragclip_hlae_{stamp}.cfg" if hlae_mode else f"fragclip_record_{stamp}.cfg"

    lines: List[str] = [
        "// ============================================================================",
        "// CS2 集锦 Demo 查看器 (FragClip Studio) - 自动生成的集锦录制脚本",
        f"// 生成时间: {datetime.now().strftime('%Y-%m-%d %H:%M:%S')} | 片段数: {len(clips)} | 目标帧率: {fps} FPS",
        "// 使用方法: 将本文件放入 game/csgo/cfg/ 目录，在游戏中控制台输入: exec " + filename,
        "// 快捷键: F6 = 下一片段 | F7 = 重播当前片段 | F8 = 切换暂停/播放",
        "// ============================================================================",
        "",
        "sv_cheats 1",
        "tv_nochat 1",
        "cl_showfps 0",
        f"cl_draw_only_deathnotices {1 if hide_hud else 0}",
        f"spec_show_xray {1 if xray else 0}",
        "demo_pause 0",
    ]

    if hlae_mode:
        lines.extend(
            [
                "",
                "// --- HLAE (Half-Life Advanced Effects) 录制配置 ---",
                f"host_framerate {fps}",
                "mirv_snd_timescale 1",
                "mirv_cmd clear",
                "// 如需分层渲染可启用: mirv_streams add normal main",
            ]
        )
    else:
        lines.extend(
            [
                "",
                "// --- 原生录制 / OBS 捕获建议配置 ---",
                "host_framerate 0",
                f"fps_max {max(fps, 300)}",
            ]
        )

    lines.append("")
    if not clips:
        lines.append('// 当前集锦清单为空，请先在“高光发现”中添加片段')
    else:
        total = len(clips)
        for idx, clip in enumerate(clips, start=1):
            s_tick, e_tick = _clip_effective_ticks(clip)
            demo_path = _format_demo_path_for_console(str(clip.get("demo_path") or clip.get("demo_filename") or ""))
            player = str(clip.get("player_name") or "").replace('"', "")
            title = str(clip.get("title") or f"Clip {idx}").replace('"', "'")
            map_name = str(clip.get("map_name") or "")
            rnum = int(clip.get("round_num") or 0)
            note = str(clip.get("note") or "").strip()
            clip_slug = _safe_cfg_name(f"{idx:02d}_{map_name}_r{rnum}_{player}")

            next_idx = idx + 1 if idx < total else 1
            lines.append(f"// 片段 #{idx}: {title} | 玩家: {player} | 地图: {map_name} R{rnum} | Tick {s_tick} -> {e_tick}")
            if note:
                lines.append(f"// 备注: {note}")

            spec_part = f'; spec_player "{player}"' if player else ""
            if hlae_mode:
                hlae_cmds = (
                    f'mirv_cmd clear; '
                    f'mirv_cmd addAtTick {s_tick} "host_framerate {fps}; startmovie {clip_slug} tga wav"; '
                    f'mirv_cmd addAtTick {e_tick} "endmovie; host_framerate 0; demo_pause"'
                )
                lines.append(
                    f'alias clip_{idx} "playdemo \\"{demo_path}\\"; demo_gototick {s_tick}{spec_part}; {hlae_cmds}; '
                    f'alias clip_current clip_{idx}; alias clip_next clip_{next_idx}; '
                    f'echo [FragClip] Loaded #{idx}/{total}: {title} (HLAE {fps}fps)"'
                )
            else:
                lines.append(
                    f'alias clip_{idx} "playdemo \\"{demo_path}\\"; demo_gototick {s_tick}{spec_part}; '
                    f'alias clip_current clip_{idx}; alias clip_next clip_{next_idx}; '
                    f'echo [FragClip] Loaded #{idx}/{total}: {title} (Tick {s_tick}-{e_tick})"'
                )
            lines.append("")

        lines.extend(
            [
                "// --- 快捷键绑定 ---",
                "alias clip_current clip_1",
                f"alias clip_next clip_{2 if total >= 2 else 1}",
                'bind "F6" "clip_next"',
                'bind "F7" "clip_current"',
                'bind "F8" "demo_togglepause"',
                'echo "========================================"',
                f'echo "[FragClip Studio] 已载入 {total} 个高光片段! 按 F6 切换下一段, F7 重播当前段, F8 暂停/继续"',
                'echo "输入 clip_1 立即跳转第一个高光片段"',
                'echo "========================================"',
            ]
        )

    content = "\n".join(lines) + "\n"
    saved_path: Optional[str] = None
    if save_to_disk:
        try:
            out_path = get_exports_dir() / filename
            out_path.write_text(content, encoding="utf-8")
            saved_path = str(out_path)
        except OSError:
            saved_path = None

    return {
        "filename": filename,
        "content": content,
        "saved_path": saved_path,
    }


def _seconds_to_smpte(seconds: float, fps: int = 30) -> str:
    total_frames = max(0, int(round(seconds * fps)))
    ff = total_frames % fps
    total_secs = total_frames // fps
    ss = total_secs % 60
    mm = (total_secs // 60) % 60
    hh = (total_secs // 3600) % 24
    return f"{hh:02d}:{mm:02d}:{ss:02d}:{ff:02d}"


def export_timeline(clips: List[Dict[str, Any]], fmt: str = "edl") -> Dict[str, Any]:
    """Export clip queue as CMX 3600 EDL, CSV, or JSON timeline markers."""
    norm_fmt = (fmt or "edl").strip().lower()
    stamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    if norm_fmt == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(
            [
                "index",
                "title",
                "player",
                "map",
                "category",
                "score",
                "demo_file",
                "demo_path",
                "round",
                "start_tick",
                "end_tick",
                "duration_sec",
                "weapons",
                "tags",
                "note",
            ]
        )
        for idx, c in enumerate(clips, start=1):
            s_tick, e_tick = _clip_effective_ticks(c)
            dur = round((e_tick - s_tick) / 64.0, 2)
            writer.writerow(
                [
                    idx,
                    c.get("title", ""),
                    c.get("player_name", ""),
                    c.get("map_name", ""),
                    c.get("category", ""),
                    c.get("score", 0),
                    c.get("demo_filename", ""),
                    c.get("demo_path", ""),
                    c.get("round_num", 0),
                    s_tick,
                    e_tick,
                    dur,
                    ", ".join(c.get("weapons") or []),
                    ", ".join(c.get("tags") or []),
                    c.get("note", ""),
                ]
            )
        return {
            "filename": f"fragclip_timeline_{stamp}.csv",
            "content": buf.getvalue(),
        }

    if norm_fmt == "json":
        timeline_clips = []
        rec_cursor = 0.0
        for idx, c in enumerate(clips, start=1):
            s_tick, e_tick = _clip_effective_ticks(c)
            dur = round((e_tick - s_tick) / 64.0, 2)
            timeline_clips.append(
                {
                    "index": idx,
                    "clip_id": c.get("clip_id"),
                    "title": c.get("title", ""),
                    "player_name": c.get("player_name", ""),
                    "map_name": c.get("map_name", ""),
                    "category": c.get("category", ""),
                    "score": c.get("score", 0),
                    "round_num": c.get("round_num", 0),
                    "demo_filename": c.get("demo_filename", ""),
                    "demo_path": c.get("demo_path", ""),
                    "start_tick": s_tick,
                    "end_tick": e_tick,
                    "duration_sec": dur,
                    "timeline_in_sec": round(rec_cursor, 2),
                    "timeline_out_sec": round(rec_cursor + dur, 2),
                    "weapons": c.get("weapons") or [],
                    "tags": c.get("tags") or [],
                    "note": c.get("note", ""),
                }
            )
            rec_cursor += dur

        payload = {
            "studio": "CS2 Demo Studio (FragClip Studio)",
            "exported_at": datetime.now().isoformat(),
            "clip_count": len(timeline_clips),
            "total_duration_sec": round(rec_cursor, 2),
            "clips": timeline_clips,
        }
        return {
            "filename": f"fragclip_timeline_{stamp}.json",
            "content": json.dumps(payload, ensure_ascii=False, indent=2),
        }

    # Default: CMX 3600 EDL for Premiere Pro / DaVinci Resolve / Jianying
    lines: List[str] = [
        "TITLE: FRAGCLIP STUDIO TIMELINE",
        "FCM: NON-DROP FRAME",
        "",
    ]
    rec_cursor = 3600.0  # Standard 01:00:00:00 timeline start
    for idx, c in enumerate(clips, start=1):
        s_tick, e_tick = _clip_effective_ticks(c)
        src_in = s_tick / 64.0
        src_out = e_tick / 64.0
        dur = max(1.0, src_out - src_in)
        rec_in = rec_cursor
        rec_out = rec_cursor + dur
        rec_cursor = rec_out

        reel = f"CS2_{idx:03d}"[:8]
        title = str(c.get("title") or f"Clip {idx}")
        player = str(c.get("player_name") or "")
        map_name = str(c.get("map_name") or "")
        demo_file = str(c.get("demo_filename") or "")
        note = str(c.get("note") or "").strip()

        lines.append(
            f"{idx:03d}  {reel:<8} V     C        "
            f"{_seconds_to_smpte(src_in)} {_seconds_to_smpte(src_out)} "
            f"{_seconds_to_smpte(rec_in)} {_seconds_to_smpte(rec_out)}"
        )
        lines.append(f"* FROM CLIP NAME: {demo_file or title}")
        comment = f"{title} | {player} | {map_name} R{c.get('round_num', 0)} | Tick {s_tick}-{e_tick}"
        if note:
            comment += f" | {note}"
        lines.append(f"* COMMENT: {comment}")
        lines.append("")

    return {
        "filename": f"fragclip_timeline_{stamp}.edl",
        "content": "\n".join(lines),
    }


def open_in_explorer(path: str) -> bool:
    """Reveal a file or directory in Windows Explorer."""
    if not path:
        return False
    norm = os.path.normpath(path)
    if os.name == "nt":
        if os.path.isfile(norm):
            subprocess.Popen(["explorer", "/select,", norm])
            return True
        if os.path.isdir(norm):
            subprocess.Popen(["explorer", norm])
            return True
        parent = os.path.dirname(norm)
        if parent and os.path.isdir(parent):
            subprocess.Popen(["explorer", parent])
            return True
    return False


def build_cs2_launch(demo_path: str, start_tick: int = 0, player_name: str = "") -> Dict[str, Any]:
    """Generate CS2 playback command and optionally launch CS2 if installed."""
    cs2_exe = find_cs2_exe()
    clean_demo = _format_demo_path_for_console(demo_path)
    safe_player = (player_name or "").replace('"', "")
    s_tick = max(0, int(start_tick or 0))

    console_cmd = f'playdemo "{clean_demo}"; demo_gototick {s_tick}'
    if safe_player:
        console_cmd += f'; spec_player "{safe_player}"'

    if cs2_exe and os.path.isfile(cs2_exe):
        # Launch CS2 with +playdemo; console command is also returned so user can jump ticks immediately
        launch_args = [cs2_exe, "-novid", "+playdemo", clean_demo]
        try:
            subprocess.Popen(launch_args, cwd=os.path.dirname(cs2_exe))
            return {
                "ok": True,
                "command": console_cmd,
                "message": f"已启动 CS2 并加载录像。进入录像后可在控制台粘贴跳转命令跳转到 Tick {s_tick}。",
            }
        except OSError as exc:
            return {
                "ok": False,
                "command": console_cmd,
                "message": f"启动 cs2.exe 失败 ({exc})，请手动打开 CS2 并在控制台执行命令。",
            }

    return {
        "ok": True,
        "command": console_cmd,
        "message": "未自动检测到本地 cs2.exe，已生成 CS2 控制台跳转命令，可直接复制在游戏控制台运行（或通过 steam://rungameid/730 启动）。",
    }
