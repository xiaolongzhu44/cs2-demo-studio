import React from 'react';
import {
  HardDrive,
  FolderKanban,
  Flame,
  Radar,
  ClipboardCheck,
  Compass,
  Clapperboard,
  Cpu,
  CheckCircle2,
  AlertTriangle,
  Crosshair,
} from 'lucide-react';
import type { HealthResponse, NavTab } from '../types';

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  demoCount: number;
  highlightCount: number;
  clipCount: number;
  isScanning: boolean;
  health: HealthResponse | null;
}

const NAV_ITEMS: {
  id: NavTab;
  label: string;
  sublabel: string;
  icon: React.FC<{ className?: string }>;
}[] = [
  { id: 'scanner', label: '硬盘扫描', sublabel: '检索 .dem / .demo / .zip', icon: HardDrive },
  { id: 'library', label: 'Demo 库', sublabel: '战绩面板 · 批量解析', icon: FolderKanban },
  { id: 'highlights', label: '高光发现', sublabel: '五杀 · 残局 · 花式击杀', icon: Flame },
  { id: 'radar', label: '2D 战术回放', sublabel: '雷达走位 · 击杀轴预览', icon: Radar },
  { id: 'review', label: '比赛复盘', sublabel: '选位 · 路线 · 急停 · 建议', icon: ClipboardCheck },
  { id: 'tside', label: 'T 侧自由人分析', sublabel: '进攻角色 · 走单作用 · 瘤子鉴定', icon: Compass },
  { id: 'clips', label: '集锦清单 & 导出', sublabel: 'HLAE / CFG / EDL 剪辑', icon: Clapperboard },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  onSelectTab,
  demoCount,
  highlightCount,
  clipCount,
  isScanning,
  health,
}) => {
  const getBadge = (id: NavTab): string | null => {
    if (id === 'scanner' && isScanning) return '扫描中';
    if (id === 'library' && demoCount > 0) return String(demoCount);
    if (id === 'highlights' && highlightCount > 0) return String(highlightCount);
    if (id === 'clips' && clipCount > 0) return String(clipCount);
    return null;
  };

  return (
    <aside className="w-[248px] shrink-0 bg-[#121722] border-r border-slate-800/90 flex flex-col select-none">
      {/* Brand Header */}
      <div className="px-4 py-4 border-b border-slate-800/80">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-500 via-amber-600 to-orange-600 flex items-center justify-center shadow-[0_0_20px_rgba(245,158,11,0.3)] border border-amber-400/40">
            <Crosshair className="w-5 h-5 text-[#0b0e14] stroke-[2.5]" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="font-black tracking-tight text-base text-slate-50">
                FragClip
              </span>
              <span className="px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider rounded bg-amber-500/20 text-amber-400 border border-amber-500/30">
                Studio
              </span>
            </div>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              CS2 集锦 Demo 查看器
            </p>
          </div>
        </div>
      </div>

      {/* Navigation */}
      <nav className="flex-1 px-2.5 py-3 space-y-1 overflow-y-auto">
        <div className="px-2.5 pb-1.5 text-[10px] font-semibold uppercase tracking-widest text-slate-500">
          集锦工作流
        </div>
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          const badge = getBadge(item.id);
          return (
            <button
              key={item.id}
              onClick={() => onSelectTab(item.id)}
              className={`w-full group flex items-center gap-3 px-3 py-2.5 rounded-lg text-left transition-all cursor-pointer border ${
                active
                  ? 'bg-amber-500/12 border-amber-500/40 text-amber-300 shadow-[inset_0_0_16px_rgba(245,158,11,0.08)]'
                  : 'bg-transparent border-transparent text-slate-300 hover:bg-[#1b2232]/80 hover:text-slate-100'
              }`}
            >
              <div
                className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 transition-colors ${
                  active
                    ? 'bg-amber-500/20 text-amber-400'
                    : 'bg-[#1b2232] text-slate-400 group-hover:text-slate-200'
                }`}
              >
                <Icon className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold truncate">{item.label}</span>
                  {badge && (
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono-num font-bold shrink-0 ${
                        item.id === 'scanner' && isScanning
                          ? 'bg-amber-500 text-[#0b0e14] animate-pulse'
                          : item.id === 'clips'
                            ? 'bg-red-500/20 text-red-300 border border-red-500/40'
                            : active
                              ? 'bg-amber-500/25 text-amber-300'
                              : 'bg-slate-800 text-slate-300'
                      }`}
                    >
                      {badge}
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-500 truncate mt-0.5">
                  {item.sublabel}
                </div>
              </div>
            </button>
          );
        })}
      </nav>

      {/* Engine & CS2 Status Card */}
      <div className="p-3 border-t border-slate-800/80">
        <div className="rounded-lg bg-[#0b0e14]/90 border border-slate-800 p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-1.5 text-slate-400 font-medium">
              <Cpu className="w-3.5 h-3.5 text-amber-400" />
              解析引擎
            </span>
            {health?.ok ? (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400">
                <CheckCircle2 className="w-3 h-3" />
                就绪
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-400">
                <AlertTriangle className="w-3 h-3" />
                连接中
              </span>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px]">
            <span className="text-slate-500">Source 2 解析器</span>
            <span
              className={`font-mono-num font-semibold ${
                health?.demoparser2_available ? 'text-sky-400' : 'text-slate-500'
              }`}
            >
              {health?.demoparser2_available ? 'demoparser2' : 'Header 模式'}
            </span>
          </div>

          <div className="flex items-center justify-between text-[11px] gap-2">
            <span className="text-slate-500 shrink-0">CS2 客户端</span>
            <span
              className={`truncate font-mono-num ${
                health?.cs2_path ? 'text-emerald-400' : 'text-slate-500'
              }`}
              title={health?.cs2_path || '未检测到本地 CS2 路径'}
            >
              {health?.cs2_path ? '已检测' : '未配置'}
            </span>
          </div>

          {health?.version && (
            <div className="pt-1.5 border-t border-slate-800/80 flex items-center justify-between text-[10px] text-slate-500 font-mono-num">
              <span>FragClip Core</span>
              <span>v{health.version}</span>
            </div>
          )}
        </div>
      </div>
    </aside>
  );
};
