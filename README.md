# CS2 集锦 Demo 查看器 (FragClip Studio)

一款面向 Counter-Strike 2 玩家与剪辑师的本地桌面工具，帮助你从硬盘快速扫描 `.dem` / `.demo` 及**完美世界竞技平台（Wmpvp）`.zip` 录像压缩包**，基于 Source 2 `demoparser2` 自动识别多杀/残局/盲狙/穿烟等高光片段，提供**逐回合比赛复盘与教练诊断**、**T 侧进攻角色与自由人/瘤子鉴定分析**，支持 2D 战术雷达实时回放预览，并一键导出 CS2 `.cfg`、HLAE、EDL、CSV、JSON 与 Markdown 复盘/鉴定报告。

## 核心功能

- **硬盘扫描与完美世界平台（Wmpvp）`.zip` 录像开箱即用 (`v1.2.0` 升级)**：
  - 一键探测常见 Steam / CS2 / **完美世界竞技平台（`%APPDATA%\Wmpvp\demo`）** / 5E / FACEIT 录像目录，跳过系统目录时自动保留平台目录。
  - 默认扫描 `.dem` / `.demo` / `.zip`（支持 `.gz`/`.bz2`），通过 `<1ms` ZIP 中央目录预读自动过滤非录像压缩包，并直接读取 Source 2 `PBDEMS2` 头部信息。
  - 透明解压缓存（`%LOCALAPPDATA%\CS2DemoStudio\extracted_cache\`）无缝打通高光识别、2D 雷达回放、比赛复盘、T 侧分析、`.cfg` 导出与 CS2 `playdemo` 游戏内启动。
- **T 侧进攻角色与自由人/瘤子鉴定工作台 (`v1.2.0` 新增)**：
  - **逐回合空间聚类角色判定**：基于每回合 T 侧全队地图坐标空间聚类与进攻事件，自动判定每位玩家的回合角色（**突破手 / 补枪手 / 道具支援 / 自由人 / 默认机动**）。
  - **走单牵制力与瘤子指数（0–100）**：量化走单玩家对正面大部队牵制、回防拖延、保枪率、无效残局击杀与单局胜率的影响，输出 0–100 **瘤子指数** 与**四档定性结论**。
  - **2D 大部队 vs 自由人轨迹对比图与报告导出**：可视化同回合大部队重心与自由人走单路线及关键事件，支持一键导出 `.md` 鉴定报告。
- **Source 2 自动高光识别**：内置 `demoparser2` 解析引擎，自动提取击杀、回合、武器与关键事件，按类型筛选多杀（3K/4K/ACE）、残局（Clutch）、狙击/穿烟/爆头等高光片段并支持自定义片段管理。
- **比赛复盘 · 教练诊断工作台 (`v1.1.0` 新增)**：
  - **五维综合诊断与能力雷达图**：对选位站位、走位路线、移动静步、开枪质量、急停控制五个维度进行 0–100 量化评分与评级（`S`–`D`），支持任意玩家切换与本地 SQLite 缓存。
  - **逐回合选位与 2D 彩色行走路线**：绘制每回合移动轨迹并按移动方式着色（**奔跑 / 静步 / 蹲伏 / 跳跃 / 静止**），标注首次接敌、击杀、阵亡与移动开枪失误点，统计早亡、无补枪阵亡、最近队友距离与回撤率。
  - **开枪与精准武器急停分析**：统计命中率、爆头率与单点/短点/扫射分布；针对步枪、狙击枪与精准手枪的每轮首枪计算开火移速与急停耗时（`ms`），提供可一键复制 `demo_gototick` 的首枪明细表。
  - **针对性改进建议与 `.md` 复盘报告导出**：结合具体回合编号与数据证据输出按优先级排序的训练处方，支持点击回合徽章跳转复盘，并一键导出 Markdown 格式教练复盘报告。
- **2D 战术雷达回放预览**：直观查看高光或复盘回合的走位、击杀点位与时间轴，快速确认是否值得进入游戏录制。
- **多格式录制与剪辑导出**：一键导出 **CS2 `.cfg`** 跳转录制脚本、**HLAE** 录制脚本、**EDL** 剪辑时间线，以及 **CSV / JSON** 结构化片段清单。
- **纯本地运行**：无需上传录像文件到云端，内置 FastAPI 后端与原生桌面窗口（`pywebview`），即开即用。

## 快速使用（下载免安装版）

1. 前往本仓库的 [Releases 页面](https://github.com/xiaolongzhu44/cs2-demo-studio/releases/latest) 下载最新版 `CS2DemoStudio.exe`（当前最新：`v1.2.0`）。
2. 双击运行 `CS2DemoStudio.exe`（Windows 10/11 64 位，内置 WebView2 桌面界面）。
3. 在应用内点击快捷路径（如 **完美世界竞技平台 Wmpvp**）或自定义目录扫描 `.dem` / `.demo` / `.zip` 录像，解析完成后即可浏览高光、进入**「比赛复盘」**或**「T 侧自由人/瘤子鉴定」**、预览 2D 雷达并导出录制脚本或 `.md` 分析报告。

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
├── backend/            # FastAPI 接口、demoparser2 解析、压缩包缓存、高光识别、比赛复盘、T 侧分析、扫描器与导出器
├── frontend/           # React + TypeScript + Vite 前端界面
├── tests/              # 后端自动化测试 (pytest)
├── main.py             # 桌面应用入口 (pywebview + uvicorn)
├── CS2DemoStudio.spec  # PyInstaller 打包配置
├── build_exe.ps1       # Windows 一键打包脚本
└── requirements.txt    # Python 依赖清单
```
