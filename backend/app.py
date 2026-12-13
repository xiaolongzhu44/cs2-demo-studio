"""FastAPI backend application for CS2 Demo Studio (CS2 集锦 Demo 查看器)."""

from __future__ import annotations

import os
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from backend import __version__
from backend.db import StudioDB
from backend.exporter import (
    build_cs2_launch,
    export_cfg,
    export_timeline,
    find_cs2_exe,
    open_in_explorer,
)
from backend.models import (
    CreateClipRequest,
    ExportCfgRequest,
    ExportEdlRequest,
    ExportReviewRequest,
    LaunchCs2Request,
    OpenFolderRequest,
    ReorderClipsRequest,
    ScanStartRequest,
    UpdateClipRequest,
)
from backend.parser import (
    DEMOPARSER2_AVAILABLE,
    DemoParseError,
    extract_replay_frames,
    parse_demo_file,
)
from backend.review import analyze_match_review, export_review_markdown
from backend.t_side import analyze_t_side, export_t_side_markdown
from backend.scanner import ScanManager, get_suggested_paths, list_drives

# Optional hook registered by main.py when running inside pywebview desktop window
_folder_picker_hook: Optional[Callable[[], Optional[str]]] = None


def set_folder_picker_hook(fn: Optional[Callable[[], Optional[str]]]) -> None:
    """Register native pywebview folder picker callback from desktop launcher."""
    global _folder_picker_hook
    _folder_picker_hook = fn


def resolve_frontend_dist() -> Path:
    """Resolve frontend/dist directory cleanly in both dev mode and PyInstaller _MEIPASS."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        meipass = Path(getattr(sys, "_MEIPASS"))
        cand = meipass / "frontend" / "dist"
        if cand.is_dir():
            return cand
    project_root = Path(__file__).resolve().parent.parent
    return project_root / "frontend" / "dist"


def _pick_folder_native() -> Optional[str]:
    if _folder_picker_hook is not None:
        try:
            picked = _folder_picker_hook()
            if picked:
                return str(picked)
            return None
        except Exception:
            pass

    # Fallback to tkinter folder dialog
    try:
        import tkinter as tk
        from tkinter import filedialog

        root = tk.Tk()
        root.withdraw()
        try:
            root.attributes("-topmost", True)
        except Exception:
            pass
        selected = filedialog.askdirectory(title="选择包含 CS2 Demo 的文件夹")
        root.destroy()
        return str(selected) if selected else None
    except Exception:
        return None


def create_app(db_path: Optional[str | Path] = None) -> FastAPI:
    """Create and configure the FastAPI application instance."""
    app = FastAPI(
        title="CS2 集锦 Demo 查看器 - FragClip Studio API",
        version=__version__,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    db = StudioDB(db_path=db_path)
    scan_manager = ScanManager(on_demo_found=db.upsert_scanned_demo)

    # Expose db & scan_manager on app.state for easy testing/introspection
    app.state.db = db
    app.state.scan_manager = scan_manager

    # ------------------------------------------------------------------
    # Health & Drives
    # ------------------------------------------------------------------

    @app.get("/api/health")
    def api_health() -> Dict[str, Any]:
        return {
            "ok": True,
            "version": __version__,
            "demoparser2_available": DEMOPARSER2_AVAILABLE,
            "cs2_path": find_cs2_exe(),
        }

    @app.get("/api/drives")
    def api_drives() -> Dict[str, Any]:
        return {
            "drives": list_drives(),
            "suggested_paths": get_suggested_paths(),
        }

    # ------------------------------------------------------------------
    # Disk Scanner Jobs
    # ------------------------------------------------------------------

    @app.post("/api/scan/start")
    def api_scan_start(req: ScanStartRequest) -> Dict[str, Any]:
        if not req.paths:
            raise HTTPException(status_code=400, detail="请至少选择一个扫描目录或磁盘")
        job_id = scan_manager.start_scan(
            paths=req.paths,
            extensions=req.extensions or [".dem", ".demo", ".zip"],
            skip_system_dirs=req.skip_system_dirs,
        )
        return {"job_id": job_id}

    @app.get("/api/scan/status/{job_id}")
    def api_scan_status(job_id: str) -> Dict[str, Any]:
        status = scan_manager.get_status(job_id)
        if status is None:
            raise HTTPException(status_code=404, detail="未找到该扫描任务")
        return status

    @app.post("/api/scan/cancel/{job_id}")
    def api_scan_cancel(job_id: str) -> Dict[str, Any]:
        ok = scan_manager.cancel_scan(job_id)
        if not ok:
            raise HTTPException(status_code=404, detail="未找到该扫描任务")
        return {"ok": True}

    # ------------------------------------------------------------------
    # Demo Library & Deep Parsing
    # ------------------------------------------------------------------

    @app.get("/api/demos")
    def api_list_demos(
        q: Optional[str] = Query(default=None),
        map_name: Optional[str] = Query(default=None, alias="map"),
        ext: Optional[str] = Query(default=None),
        only_parsed: Optional[bool] = Query(default=None),
    ) -> Dict[str, Any]:
        demos = db.list_demos(q=q, map_name=map_name, ext=ext, only_parsed=only_parsed)
        return {"demos": demos}

    @app.delete("/api/demos/{demo_id}")
    def api_delete_demo(demo_id: int) -> Dict[str, Any]:
        deleted = db.delete_demo(demo_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="未找到该 Demo 记录")
        return {"ok": True}

    @app.get("/api/demos/{demo_id}")
    def api_get_demo(demo_id: int) -> Dict[str, Any]:
        state = db.get_demo_cache_state(demo_id)
        if state is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 记录")
        return {
            "demo": state["demo"],
            "players": state["players"],
            "rounds": state["rounds"],
            "highlights": state["highlights"],
        }

    @app.post("/api/demos/{demo_id}/parse")
    def api_parse_demo(demo_id: int, force: bool = Query(default=False)) -> Dict[str, Any]:
        demo = db.get_demo(demo_id)
        if demo is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 记录")

        if not force and db.is_cache_valid(demo_id):
            cached = db.get_demo_cache_state(demo_id)
            if cached:
                return {
                    "demo": cached["demo"],
                    "players": cached["players"],
                    "rounds": cached["rounds"],
                    "highlights": cached["highlights"],
                }

        demo_path = demo["path"]
        try:
            st = os.stat(demo_path)
            file_mtime = float(st.st_mtime)
            file_size = int(st.st_size)
        except OSError:
            err = f"Demo 文件不存在或无法访问：{demo_path}"
            db.save_parse_error(demo_id, err)
            raise HTTPException(status_code=400, detail=err)

        try:
            parsed = parse_demo_file(demo_id=demo_id, demo_path=demo_path)
        except DemoParseError as exc:
            err = str(exc)
            db.save_parse_error(demo_id, err)
            raise HTTPException(status_code=400, detail=err)
        except Exception as exc:
            err = f"解析 Demo 时发生异常：{exc}"
            db.save_parse_error(demo_id, err)
            raise HTTPException(status_code=500, detail=err)

        updated_demo = db.save_parsed_demo(
            demo_id=demo_id,
            summary_updates=parsed["summary"],
            players=parsed["players"],
            rounds=parsed["rounds"],
            highlights=parsed["highlights"],
            file_mtime=file_mtime,
            file_size=file_size,
        )
        # Re-read highlights so DB-assigned IDs are exact
        fresh = db.get_demo_cache_state(demo_id)
        return {
            "demo": updated_demo,
            "players": parsed["players"],
            "rounds": parsed["rounds"],
            "highlights": fresh["highlights"] if fresh else parsed["highlights"],
        }

    # ------------------------------------------------------------------
    # Highlights & 2D Radar Replay
    # ------------------------------------------------------------------

    @app.get("/api/highlights")
    def api_list_highlights(
        player: Optional[str] = Query(default=None),
        category: Optional[str] = Query(default=None),
        map_name: Optional[str] = Query(default=None, alias="map"),
        min_score: Optional[int] = Query(default=None),
        weapon: Optional[str] = Query(default=None),
        demo_id: Optional[int] = Query(default=None),
    ) -> Dict[str, Any]:
        items = db.list_highlights(
            player=player,
            category=category,
            map_name=map_name,
            min_score=min_score,
            weapon=weapon,
            demo_id=demo_id,
        )
        return {"highlights": items}

    @app.get("/api/demos/{demo_id}/replay")
    def api_demo_replay(
        demo_id: int,
        start_tick: int = Query(default=0, ge=0),
        end_tick: int = Query(default=1280, ge=1),
        step: int = Query(default=8, ge=1, le=64),
    ) -> Dict[str, Any]:
        demo = db.get_demo(demo_id)
        if demo is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 记录")
        try:
            return extract_replay_frames(
                demo_path=demo["path"],
                start_tick=start_tick,
                end_tick=end_tick,
                step=step,
            )
        except DemoParseError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"提取 2D 战术回放失败：{exc}")

    # ------------------------------------------------------------------
    # Match Review & Coaching Analysis (比赛复盘)
    # ------------------------------------------------------------------

    def _compute_or_load_review(
        demo_id: int,
        steamid: Optional[str] = None,
        force: bool = False,
    ) -> Dict[str, Any]:
        demo = db.get_demo(demo_id)
        if demo is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 记录")

        demo_path = demo["path"]
        try:
            st = os.stat(demo_path)
            file_mtime = float(st.st_mtime)
            file_size = int(st.st_size)
        except OSError:
            raise HTTPException(status_code=400, detail=f"Demo 文件不存在或无法访问：{demo_path}")

        # Auto-parse demo first if not yet parsed or cache stale
        if not db.is_cache_valid(demo_id):
            try:
                parsed = parse_demo_file(demo_id=demo_id, demo_path=demo_path)
            except DemoParseError as exc:
                db.save_parse_error(demo_id, str(exc))
                raise HTTPException(status_code=400, detail=str(exc))
            except Exception as exc:
                err = f"解析 Demo 失败：{exc}"
                db.save_parse_error(demo_id, err)
                raise HTTPException(status_code=500, detail=err)

            demo = db.save_parsed_demo(
                demo_id=demo_id,
                summary_updates=parsed["summary"],
                players=parsed["players"],
                rounds=parsed["rounds"],
                highlights=parsed["highlights"],
                file_mtime=file_mtime,
                file_size=file_size,
            )

        state = db.get_demo_cache_state(demo_id)
        if state is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 解析数据")

        # Resolve effective steamid key for cache lookup
        req_sid = (steamid or "").strip()
        players = state.get("players") or []
        effective_sid = req_sid
        if not effective_sid and players:
            cname = str(state["demo"].get("client_name") or "").strip().lower()
            matched = next((p for p in players if str(p.get("name") or "").strip().lower() == cname), None)
            if matched is None:
                matched = max(players, key=lambda p: (int(p.get("kills", 0)), -int(p.get("deaths", 0))))
            effective_sid = str(matched.get("steamid") or matched.get("name") or "")

        if not force and effective_sid:
            cached = db.get_review_cache(demo_id, effective_sid, file_mtime, file_size)
            if cached is not None:
                return cached

        try:
            review = analyze_match_review(
                demo_path=demo_path,
                demo_record=state["demo"],
                parsed_detail=state,
                steamid=req_sid or None,
            )
        except DemoParseError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"生成比赛复盘失败：{exc}")

        cache_sid = str(review.get("selected_player", {}).get("steamid") or effective_sid)
        if cache_sid:
            db.save_review_cache(demo_id, cache_sid, file_mtime, file_size, review)
        return review

    @app.get("/api/demos/{demo_id}/review")
    def api_demo_review(
        demo_id: int,
        steamid: Optional[str] = Query(default=None),
        force: bool = Query(default=False),
    ) -> Dict[str, Any]:
        return _compute_or_load_review(demo_id=demo_id, steamid=steamid, force=force)

    @app.post("/api/demos/{demo_id}/review/export")
    def api_export_review(demo_id: int, req: ExportReviewRequest) -> Dict[str, Any]:
        review = _compute_or_load_review(demo_id=demo_id, steamid=req.steamid, force=False)
        return export_review_markdown(review)

    # ------------------------------------------------------------------
    # T-Side Offensive Role & Lurker / Tumor Analysis
    # ------------------------------------------------------------------

    def _compute_or_load_t_side(
        demo_id: int,
        force: bool = False,
    ) -> Dict[str, Any]:
        demo = db.get_demo(demo_id)
        if demo is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 记录")

        demo_path = demo["path"]
        try:
            st = os.stat(demo_path)
            file_mtime = float(st.st_mtime)
            file_size = int(st.st_size)
        except OSError:
            raise HTTPException(status_code=400, detail=f"Demo 文件不存在或无法访问：{demo_path}")

        if not db.is_cache_valid(demo_id):
            try:
                parsed = parse_demo_file(demo_id=demo_id, demo_path=demo_path)
            except DemoParseError as exc:
                db.save_parse_error(demo_id, str(exc))
                raise HTTPException(status_code=400, detail=str(exc))
            except Exception as exc:
                err = f"解析 Demo 失败：{exc}"
                db.save_parse_error(demo_id, err)
                raise HTTPException(status_code=500, detail=err)

            db.save_parsed_demo(
                demo_id=demo_id,
                summary_updates=parsed["summary"],
                players=parsed["players"],
                rounds=parsed["rounds"],
                highlights=parsed["highlights"],
                file_mtime=file_mtime,
                file_size=file_size,
            )

        if not force:
            cached = db.get_t_side_cache(demo_id, file_mtime, file_size)
            if cached is not None:
                return cached

        state = db.get_demo_cache_state(demo_id)
        if state is None:
            raise HTTPException(status_code=404, detail="未找到该 Demo 解析数据")

        try:
            analysis = analyze_t_side(
                demo_path=demo_path,
                demo_record=state["demo"],
                parsed_detail=state,
            )
        except DemoParseError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
        except Exception as exc:
            raise HTTPException(status_code=500, detail=f"生成 T 侧进攻分析失败：{exc}")

        db.save_t_side_cache(demo_id, file_mtime, file_size, analysis)
        return analysis

    @app.get("/api/demos/{demo_id}/t-side-analysis")
    def api_demo_t_side_analysis(
        demo_id: int,
        force: bool = Query(default=False),
    ) -> Dict[str, Any]:
        return _compute_or_load_t_side(demo_id=demo_id, force=force)

    @app.post("/api/demos/{demo_id}/t-side-analysis/export")
    def api_export_t_side_analysis(demo_id: int) -> Dict[str, Any]:
        analysis = _compute_or_load_t_side(demo_id=demo_id, force=False)
        return export_t_side_markdown(analysis)

    # ------------------------------------------------------------------
    # Fragmovie Clip Queue
    # ------------------------------------------------------------------

    @app.get("/api/clips")
    def api_list_clips() -> Dict[str, Any]:
        return {"clips": db.list_clips()}

    @app.post("/api/clips")
    def api_add_clip(req: CreateClipRequest) -> Dict[str, Any]:
        payload = req.model_dump(exclude_unset=True)
        clip = db.add_clip(payload)
        return clip

    @app.patch("/api/clips/{clip_id}")
    def api_update_clip(clip_id: int, req: UpdateClipRequest) -> Dict[str, Any]:
        updates = req.model_dump(exclude_unset=True)
        clip = db.update_clip(clip_id, updates)
        if clip is None:
            raise HTTPException(status_code=404, detail="未找到该集锦片段")
        return clip

    @app.delete("/api/clips/{clip_id}")
    def api_delete_clip(clip_id: int) -> Dict[str, Any]:
        deleted = db.delete_clip(clip_id)
        if not deleted:
            raise HTTPException(status_code=404, detail="未找到该集锦片段")
        return {"ok": True}

    @app.post("/api/clips/reorder")
    def api_reorder_clips(req: ReorderClipsRequest) -> Dict[str, Any]:
        clips = db.reorder_clips(req.clip_ids)
        return {"ok": True, "clips": clips}

    # ------------------------------------------------------------------
    # Exporters (.cfg / HLAE & EDL / CSV / JSON)
    # ------------------------------------------------------------------

    @app.post("/api/export/cfg")
    def api_export_cfg(req: ExportCfgRequest) -> Dict[str, Any]:
        clips = db.list_clips(clip_ids=req.clip_ids if req.clip_ids else None)
        return export_cfg(
            clips=clips,
            hide_hud=req.hide_hud,
            xray=req.xray,
            hlae_mode=req.hlae_mode,
            fps=req.fps,
        )

    @app.post("/api/export/edl")
    def api_export_edl(req: ExportEdlRequest) -> Dict[str, Any]:
        clips = db.list_clips(clip_ids=req.clip_ids if req.clip_ids else None)
        return export_timeline(clips=clips, fmt=req.format)

    # ------------------------------------------------------------------
    # Desktop System Helpers
    # ------------------------------------------------------------------

    @app.post("/api/system/open-folder")
    def api_open_folder(req: OpenFolderRequest) -> Dict[str, Any]:
        ok = open_in_explorer(req.path)
        if not ok:
            raise HTTPException(status_code=404, detail="目标路径不存在，无法打开资源管理器")
        return {"ok": True}

    @app.post("/api/system/pick-folder")
    def api_pick_folder() -> Dict[str, Any]:
        picked = _pick_folder_native()
        return {"path": picked}

    @app.post("/api/system/launch-cs2")
    def api_launch_cs2(req: LaunchCs2Request) -> Dict[str, Any]:
        return build_cs2_launch(
            demo_path=req.demo_path,
            start_tick=req.start_tick,
            player_name=req.player_name,
        )

    # ------------------------------------------------------------------
    # Frontend SPA Static Serving (Dev + PyInstaller _MEIPASS)
    # ------------------------------------------------------------------

    dist_dir = resolve_frontend_dist()
    assets_dir = dist_dir / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str) -> Any:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        dist = resolve_frontend_dist()
        if full_path:
            candidate = (dist / full_path).resolve()
            try:
                candidate.relative_to(dist.resolve())
                if candidate.is_file():
                    return FileResponse(str(candidate))
            except ValueError:
                pass
        index_html = dist / "index.html"
        if index_html.is_file():
            return FileResponse(str(index_html))
        return {
            "ok": True,
            "message": "CS2 Demo Studio API is running. Build frontend/dist to view the UI.",
        }

    return app


app = create_app()
