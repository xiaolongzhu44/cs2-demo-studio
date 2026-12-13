# -*- mode: python ; coding: utf-8 -*-
"""PyInstaller spec for CS2 集锦 Demo 查看器 (FragClip Studio).

Produces a standalone single-file Windows executable at dist/CS2DemoStudio.exe
bundling:
- frontend/dist static assets
- backend FastAPI/Uvicorn app & SQLite/scanner/parser/exporter modules
- demoparser2 native Rust extension (.pyd)
- pywebview / pythonnet / clr_loader / WebView2Loader.dll runtime files
"""

from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

block_cipher = None

PROJECT_ROOT = Path(SPECPATH).resolve()
FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"

datas = []
binaries = []
hiddenimports = [
    # Project backend modules
    "backend",
    "backend.app",
    "backend.db",
    "backend.models",
    "backend.scanner",
    "backend.parser",
    "backend.highlights",
    "backend.exporter",
    "backend.review",
    "backend.t_side",
    "backend.archive",
    # Uvicorn dynamic imports
    "uvicorn",
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.loops.asyncio",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.http.h11_impl",
    "uvicorn.protocols.http.httptools_impl",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.protocols.websockets.websockets_impl",
    "uvicorn.protocols.websockets.wsproto_impl",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "uvicorn.lifespan.off",
    # FastAPI / Starlette / Pydantic / AnyIO
    "fastapi",
    "starlette",
    "starlette.responses",
    "starlette.staticfiles",
    "starlette.middleware",
    "starlette.middleware.cors",
    "pydantic",
    "pydantic_core",
    "anyio",
    "anyio._backends",
    "anyio._backends._asyncio",
    "h11",
    # demoparser2 dynamic runtime dependencies (loaded inside Rust .pyd)
    "demoparser2",
    "pandas",
    "numpy",
    "polars",
    "_polars_runtime_32",
    "pyarrow",
    "dateutil",
    "tzdata",
    # Desktop window & dialogs
    "webview",
    "webview.platforms.winforms",
    "webview.platforms.edgechromium",
    "clr",
    "tkinter",
    "tkinter.filedialog",
    # Standard libs occasionally missed in frozen builds
    "sqlite3",
    "ctypes",
    "ctypes.wintypes",
    "winreg",
]

# Bundle compiled React/Vite frontend assets
if FRONTEND_DIST.exists():
    datas.append((str(FRONTEND_DIST), "frontend/dist"))
else:
    raise FileNotFoundError(
        f"Frontend build output not found at {FRONTEND_DIST}. Run 'npm run build' in frontend/ first."
    )

# Collect packages with native extensions, DLLs, or dynamic plugins
for pkg in (
    "demoparser2",
    "polars",
    "_polars_runtime_32",
    "pyarrow",
    "pandas",
    "numpy",
    "tzdata",
    "webview",
    "pythonnet",
    "clr_loader",
    "pydantic",
    "uvicorn",
):
    try:
        pkg_datas, pkg_bins, pkg_hidden = collect_all(pkg)
        datas.extend(pkg_datas)
        binaries.extend(pkg_bins)
        hiddenimports.extend(pkg_hidden)
    except Exception:
        pass

for subpkg in ("backend", "starlette", "fastapi"):
    try:
        hiddenimports.extend(collect_submodules(subpkg))
    except Exception:
        pass

# Deduplicate hiddenimports while preserving order
hiddenimports = list(dict.fromkeys(hiddenimports))

a = Analysis(
    [str(PROJECT_ROOT / "main.py")],
    pathex=[str(PROJECT_ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        "pytest",
        "_pytest",
        "unittest",
        "matplotlib",
        "scipy",
        "IPython",
        "jupyter",
        "notebook",
    ],
    win_no_prefer_redirects=False,
    win_private_assemblies=False,
    cipher=block_cipher,
    noarchive=False,
)

pyz = PYZ(a.pure, a.zipped_data, cipher=block_cipher)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.zipfiles,
    a.datas,
    [],
    name="CS2DemoStudio",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
