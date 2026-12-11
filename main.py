"""Desktop entry point for CS2 集锦 Demo 查看器 - FragClip Studio."""

from __future__ import annotations

import argparse
import multiprocessing
import os
import socket
import sys
import threading
import time
import urllib.request
from typing import Optional

import uvicorn

from backend.app import app, set_folder_picker_hook


def _ensure_stdio() -> bool:
    """Guard against sys.stdout/stderr being None in PyInstaller windowed (console=False) builds.
    Returns True if stdio was missing and had to be redirected to os.devnull.
    """
    redirected = False
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
        redirected = True
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")
        redirected = True
    return redirected


def _find_free_port(host: str = "127.0.0.1", preferred: int = 18420) -> int:
    """Try preferred port first; fall back to an OS-assigned ephemeral free port."""
    for port in (preferred, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, port))
                return int(s.getsockname()[1])
            except OSError:
                continue
    return preferred


def _wait_for_server(url: str, timeout: float = 10.0) -> bool:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.1)
    return False


def _run_uvicorn_in_thread(host: str, port: int, disable_log_config: bool = False) -> tuple[uvicorn.Server, threading.Thread]:
    kwargs: dict = {
        "host": host,
        "port": port,
        "log_level": "warning",
        "access_log": False,
    }
    if disable_log_config:
        kwargs["log_config"] = None
    config = uvicorn.Config(app, **kwargs)
    server = uvicorn.Server(config)
    # Disable uvicorn signal handlers when running inside a background thread
    server.install_signal_handlers = lambda: None  # type: ignore[method-assign]
    thread = threading.Thread(target=server.run, name="cs2-studio-api", daemon=True)
    thread.start()
    return server, thread


def main(argv: Optional[list[str]] = None) -> int:
    stdio_redirected = _ensure_stdio()
    disable_log_config = bool(getattr(sys, "frozen", False) or stdio_redirected)

    parser = argparse.ArgumentParser(description="CS2 集锦 Demo 查看器 - FragClip Studio")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=0, help="Port to bind (0 = auto)")
    parser.add_argument("--web-only", action="store_true", help="Run HTTP server only without pywebview desktop window")
    args = parser.parse_args(argv)

    host = args.host
    port = args.port if args.port > 0 else _find_free_port(host=host, preferred=18420)

    if args.web_only:
        if not stdio_redirected:
            print(f"CS2 Demo Studio running at http://{host}:{port}", flush=True)
        run_kwargs: dict = {
            "host": host,
            "port": port,
            "log_level": "warning" if disable_log_config else "info",
        }
        if disable_log_config:
            run_kwargs["log_config"] = None
            run_kwargs["access_log"] = False
        uvicorn.run(app, **run_kwargs)
        return 0

    server, _thread = _run_uvicorn_in_thread(host, port, disable_log_config=disable_log_config)
    base_url = f"http://{host}:{port}"
    _wait_for_server(f"{base_url}/api/health", timeout=12.0)

    try:
        import webview  # type: ignore
    except Exception as exc:
        print(f"pywebview unavailable ({exc}); falling back to web server at {base_url}", file=sys.stderr)
        try:
            while _thread.is_alive():
                time.sleep(0.5)
        except KeyboardInterrupt:
            pass
        server.should_exit = True
        return 0

    window = webview.create_window(
        title="CS2 集锦 Demo 查看器 - FragClip Studio",
        url=base_url,
        width=1400,
        height=880,
        min_size=(1100, 700),
        background_color="#0b0e14",
    )

    def _pick_folder() -> Optional[str]:
        try:
            dialog_type = getattr(webview, "FileDialog", None)
            folder_flag = dialog_type.FOLDER if dialog_type and hasattr(dialog_type, "FOLDER") else webview.FOLDER_DIALOG
            result = window.create_file_dialog(folder_flag)
            if result and len(result) > 0:
                return str(result[0])
        except Exception:
            pass
        return None

    set_folder_picker_hook(_pick_folder)

    try:
        webview.start(debug=False)
    finally:
        set_folder_picker_hook(None)
        server.should_exit = True

    return 0


if __name__ == "__main__":
    multiprocessing.freeze_support()
    raise SystemExit(main())
