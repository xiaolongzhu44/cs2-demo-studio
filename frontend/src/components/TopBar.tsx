import React from 'react';
import {
  Activity,
  Clapperboard,
  Download,
  Flame,
  FolderOpen,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { NavTab, ScanStatus } from '../types';

interface TopBarProps {
  activeTab: NavTab;
  demoCount: number;
  parsedDemoCount: number;
  highlightCount: number;
  clipCount: number;
  scanStatus: ScanStatus | null;
  onRefreshAll: () => void;
  isRefreshing: boolean;
  onOpenExport: () => void;
  onJumpToScanner: () => void;
}

const TAB_META: Record<NavTab, { title: string; desc: string }> = {
  scanner: {
    title: '硬盘扫描',
    desc: '快速检索全盘、Steam/CS2 回放与完美世界竞技平台目录中的 .dem / .demo / .zip 录像文件',
  },
  library: {
    title: 'Demo 库',
    desc: '管理本地 CS2 录像、一键批量解析高光，查看全场战绩与回合时间轴',
  },
  highlights: {
    title: '高光发现 · 集锦筛选器',
    desc: '按选手、五杀/四杀/残局、武器、地图和热度评分精准筛选剪辑素材',
  },
  radar: {
    title: '2D 战术回放预览器',
    desc: '交互式战术雷达回放，实时同步击杀播报，精调前摇/后摇后一键入库',
  },
  review: {
    title: '比赛复盘 · 教练诊断工作台',
    desc: '逐回合深度剖析选位、行走路线、静步/奔跑方式、开枪与急停质量，输出针对性训练处方',
  },
  tside: {
    title: 'T 侧进攻角色 & 自由人 / 瘤子鉴定',
    desc: '基于全队走位自动识别突破/补枪/支援/自由人，量化走单对正面大部队与胜率的作用，揪出脱离团队的瘤子',
  },
  clips: {
    title: '集锦清单 & 导出工作台',
    desc: '编排视频集锦片段顺序，一键导出 CS2 录制 .cfg / HLAE 脚本与剪辑时间轴',
  },
};

export const TopBar: React.FC<TopBarProps> = ({
  activeTab,
  demoCount,
  parsedDemoCount,
  highlightCount,
  clipCount,
  scanStatus,
  onRefreshAll,
  isRefreshing,
  onOpenExport,
  onJumpToScanner,
}) => {
  const meta = TAB_META[activeTab];
  const scanning = scanStatus?.status === 'running' || scanStatus?.status === 'pending';

  return (
    <header className="h-[62px] shrink-0 bg-[#121722]/95 border-b border-slate-800/90 px-5 flex items-center justify-between gap-4 select-none">
      <div className="min-w-0">
        <div className="flex items-center gap-2.5">
          <h1 className="text-base font-bold text-slate-50 tracking-tight truncate">
            {meta.title}
          </h1>
          {scanning && (
            <button
              onClick={onJumpToScanner}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold bg-amber-500/15 text-amber-300 border border-amber-500/40 hover:bg-amber-500/25 transition-colors cursor-pointer"
            >
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>扫描中 · 已发现 {scanStatus?.found_count ?? 0} 个</span>
            </button>
          )}
        </div>
        <p className="text-xs text-slate-400 truncate mt-0.5">{meta.desc}</p>
      </div>

      <div className="flex items-center gap-3 shrink-0">
        {/* Compact live counters */}
        <div className="hidden xl:flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-800 text-xs">
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
            <span>Demo</span>
            <strong className="font-mono-num text-slate-100">{demoCount}</strong>
            <span className="text-slate-600 text-[11px]">({parsedDemoCount} 已解析)</span>
          </span>
          <span className="w-px h-3.5 bg-slate-800" />
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <Flame className="w-3.5 h-3.5 text-amber-400" />
            <span>高光</span>
            <strong className="font-mono-num text-amber-300">{highlightCount}</strong>
          </span>
          <span className="w-px h-3.5 bg-slate-800" />
          <span className="inline-flex items-center gap-1.5 text-slate-400">
            <Clapperboard className="w-3.5 h-3.5 text-red-400" />
            <span>清单</span>
            <strong className="font-mono-num text-red-300">{clipCount}</strong>
          </span>
        </div>

        <button
          onClick={onRefreshAll}
          disabled={isRefreshing}
          title="同步刷新 Demo 库、高光与清单"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700/80 border border-slate-700/80 text-xs font-medium text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin text-amber-400' : ''}`} />
          <span>刷新</span>
        </button>

        <button
          onClick={onOpenExport}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-bold shadow-[0_0_15px_rgba(245,158,11,0.28)] transition-all cursor-pointer"
        >
          {clipCount > 0 ? (
            <Download className="w-3.5 h-3.5 stroke-[2.5]" />
          ) : (
            <Activity className="w-3.5 h-3.5 stroke-[2.5]" />
          )}
          <span>导出集锦{clipCount > 0 ? ` (${clipCount})` : ''}</span>
        </button>
      </div>
    </header>
  );
};
