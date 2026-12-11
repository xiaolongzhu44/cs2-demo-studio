# CS2 集锦 Demo 查看器 (FragClip Studio)

一款面向 Counter-Strike 2 玩家与剪辑师的本地桌面工具，帮助你从硬盘快速扫描 `.dem` / `.demo` 录像文件，基于 Source 2 `demoparser2` 自动识别多杀/残局/盲狙/穿烟等高光片段，在 2D 战术雷达上实时回放预览，并一键导出 CS2 `.cfg`、HLAE、EDL、CSV、JSON 录制与剪辑清单。

## 核心功能

- **硬盘扫描与自动发现**：支持一键探测常见 Steam / CS2 / 完美 / FACEIT 录像目录，也支持自定义目录递归扫描 `.dem` / `.demo` 文件并本地 SQLite 缓存索引。
- **Source 2 自动高光识别**：内置 `demoparser2` 解析引擎，自动提取击杀、回合、武器与关键事件，按类型筛选多杀（3K/4K/ACE）、残局（Clutch）、狙击/穿烟/爆头等高光片段并支持自定义片段管理。
- **2D 战术雷达回放预览**：直观查看高光回合的走位、击杀点位与时间轴，快速确认是否值得进入游戏录制。
- **多格式录制与剪辑导出**：一键导出 **CS2 `.cfg`** 跳转录制脚本、**HLAE** 录制脚本、**EDL** 剪辑时间线，以及 **CSV / JSON** 结构化片段清单。
- **纯本地运行**：无需上传录像文件到云端，内置 FastAPI 后端与原生桌面窗口（`pywebview`），即开即用。

## 快速使用（下载免安装版）

1. 前往本仓库的 [Releases 页面](https://github.com/xiaolongzhu44/cs2-demo-studio/releases/latest) 下载 `CS2DemoStudio.exe`。
2. 双击运行 `CS2DemoStudio.exe`（Windows 10/11 64 位，内置 WebView2 桌面界面）。
3. 在应用内点击扫描目录导入你的 `.dem` / `.demo` 文件，解析完成后即可浏览高光、预览 2D 雷达并导出录制脚本。

> 提示：如需仅启动本地 HTTP 服务并通过浏览器访问，可在命令行运行 `CS2DemoStudio.exe --web-only --port 18420`。

## 从源码构建

### 环境要求

- Windows 10 / 11 (x64)
- Python 3.10+
- Node.js 18+ 与 npm

### 1. 准备依赖

```powershell
# 克隆仓库
git clone https://github.com/xiaolongzhu44/cs2-demo-studio.git
cd cs2-demo-studio

# 创建并激活 Python 虚拟环境
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt

# 构建前端静态资源
cd frontend
npm install
npm run build
cd ..
```

### 2. 开发运行

```powershell
# 启动桌面窗口
.\.venv\Scripts\python.exe main.py

# 或仅启动 Web 服务（默认端口 18420）
.\.venv\Scripts\python.exe main.py --web-only
```

### 3. 打包单文件 Windows `.exe`

项目提供了一键打包脚本 `build_exe.ps1`（使用 PyInstaller 与 `CS2DemoStudio.spec`）：

```powershell
# 完整构建前端并打包 dist\CS2DemoStudio.exe
.\build_exe.ps1 -Clean

# 若前端已构建完成，可跳过 npm build
.\build_exe.ps1 -SkipFrontendBuild
```

打包完成后可在 `dist\CS2DemoStudio.exe` 获取独立可执行文件。

## 目录结构

```text
cs2-demo-studio/
├── backend/            # FastAPI 接口、demoparser2 解析、高光识别、扫描器与导出器
├── frontend/           # React + TypeScript + Vite 前端界面
├── tests/              # 后端自动化测试 (pytest)
├── main.py             # 桌面应用入口 (pywebview + uvicorn)
├── CS2DemoStudio.spec  # PyInstaller 打包配置
├── build_exe.ps1       # Windows 一键打包脚本
└── requirements.txt    # Python 依赖清单
```
