import React, { useMemo, useState } from 'react';
import {
  Search,
  Flame,
  Radar,
  Plus,
  Check,
  Copy,
  Play,
  SlidersHorizontal,
  User,
  Crosshair,
  Map as MapIcon,
  RotateCcw,
  Sparkles,
  Loader2,
} from 'lucide-react';
import { api } from '../api';
import type { HighlightClip, RadarTarget } from '../types';
import {
  buildCs2JumpCommand,
  copyToClipboard,
  formatCategoryLabel,
  formatShortSec,
  formatTagLabel,
  formatWeaponName,
  getMapMeta,
  getScoreTier,
  KNOWN_MAPS,
} from '../utils/format';
import { KillfeedRow } from '../components/KillfeedBadge';

interface HighlightsHubViewProps {
  highlights: HighlightClip[];
  loading: boolean;
  initialPlayerFilter: string;
  onClearInitialPlayerFilter: () => void;
  queuedHighlightIds: Set<number>;
  onOpenRadar: (target: RadarTarget) => void;
  onAddClip: (highlight: HighlightClip) => Promise<void>;
  onGoToLibrary: () => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const CATEGORIES = [
  { id: '', label: '全部高光' },
  { id: 'ACE', label: '5K / ACE' },
  { id: '4K', label: '4K 四杀' },
  { id: '3K', label: '3K 三杀' },
  { id: 'CLUTCH', label: '残局 CLUTCH' },
  { id: 'STYLE', label: '花式击杀 STYLE' },
];

const POPULAR_WEAPONS = ['awp', 'ak47', 'm4a1_silencer', 'm4a1', 'deagle', 'usp_silencer', 'glock', 'ssg08'];

function matchesCategory(h: HighlightClip, cat: string): boolean {
  if (!cat) return true;
  const c = (h.category || '').toUpperCase();
  const tags = (h.tags || []).map((t) => t.toUpperCase());
  if (cat === 'ACE') {
    return c.includes('5K') || c.includes('ACE') || h.kill_count >= 5 || tags.some((t) => t.includes('5K') || t.includes('ACE'));
  }
  if (cat === '4K') {
    return c.includes('4K') || h.kill_count === 4 || tags.includes('4K');
  }
  if (cat === '3K') {
    return c.includes('3K') || h.kill_count === 3 || tags.includes('3K');
  }
  if (cat === 'CLUTCH') {
    return c.includes('CLUTCH') || tags.some((t) => t.includes('CLUTCH') || /^1V[1-5]$/.test(t));
  }
  if (cat === 'STYLE') {
    return (
      c.includes('STYLE') ||
      c.includes('TRICK') ||
      tags.some((t) => ['NOSCOPE', 'THRUSMOKE', 'WALLBANG', 'BLIND', 'AIRSHOT'].includes(t)) ||
      (h.kills || []).some((k) => k.noscope || k.thrusmoke || k.wallbang || k.blind || k.airshot)
    );
  }
  return c.includes(cat);
}

export const HighlightsHubView: React.FC<HighlightsHubViewProps> = ({
  highlights,
  loading,
  initialPlayerFilter,
  onClearInitialPlayerFilter,
  queuedHighlightIds,
  onOpenRadar,
  onAddClip,
  onGoToLibrary,
  onToast,
}) => {
  const [playerQuery, setPlayerQuery] = useState(initialPlayerFilter);
  const [category, setCategory] = useState('');
  const [weapon, setWeapon] = useState('');
  const [mapFilter, setMapFilter] = useState('');
  const [minScore, setMinScore] = useState(0);
  const [sortBy, setSortBy] = useState<'score' | 'kills' | 'round'>('score');
  const [addingId, setAddingId] = useState<number | null>(null);

  // Sync external player filter jumps (e.g. clicking a player in DemoDetailDrawer)
  React.useEffect(() => {
    if (initialPlayerFilter) {
      setPlayerQuery(initialPlayerFilter);
      onClearInitialPlayerFilter();
    }
  }, [initialPlayerFilter, onClearInitialPlayerFilter]);

  // Top players quick chips
  const topPlayers = useMemo(() => {
    const counts = new Map<string, number>();
    highlights.forEach((h) => {
      if (h.player_name) {
        counts.set(h.player_name, (counts.get(h.player_name) || 0) + 1);
      }
    });
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8);
  }, [highlights]);

  const availableWeapons = useMemo(() => {
    const set = new Set<string>(POPULAR_WEAPONS);
    highlights.forEach((h) => {
      (h.weapons || []).forEach((w) => set.add(w.replace(/^weapon_/i, '').toLowerCase()));
    });
    return Array.from(set);
  }, [highlights]);

  const availableMaps = useMemo(() => {
    const set = new Set<string>(KNOWN_MAPS.map((m) => m.code));
    highlights.forEach((h) => {
      if (h.map_name) set.add(h.map_name);
    });
    return Array.from(set);
  }, [highlights]);

  const filtered = useMemo(() => {
    const pq = playerQuery.trim().toLowerCase();
    const wq = weapon.trim().toLowerCase();
    return highlights
      .filter((h) => {
        if (pq && !(h.player_name || '').toLowerCase().includes(pq)) return false;
        if (!matchesCategory(h, category)) return false;
        if (mapFilter && (h.map_name || '').toLowerCase() !== mapFilter.toLowerCase()) return false;
        if (minScore > 0 && (h.score || 0) < minScore) return false;
        if (wq) {
          const hw = (h.weapons || []).map((w) => w.replace(/^weapon_/i, '').toLowerCase());
          const kw = (h.kills || []).map((k) => (k.weapon || '').replace(/^weapon_/i, '').toLowerCase());
          if (!hw.some((x) => x.includes(wq)) && !kw.some((x) => x.includes(wq))) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (sortBy === 'kills') return (b.kill_count - a.kill_count) || (b.score - a.score);
        if (sortBy === 'round') return a.round_num - b.round_num;
        return (b.score - a.score) || (b.kill_count - a.kill_count);
      });
  }, [highlights, playerQuery, category, weapon, mapFilter, minScore, sortBy]);

  const resetFilters = () => {
    setPlayerQuery('');
    setCategory('');
    setWeapon('');
    setMapFilter('');
    setMinScore(0);
  };

  const handleCopyCmd = async (h: HighlightClip) => {
    const cmd = buildCs2JumpCommand(h.demo_path || h.demo_filename, h.start_tick, h.player_name);
    const ok = await copyToClipboard(cmd);
    if (ok) {
      onToast('success', '已复制 CS2 控制台跳转命令', cmd);
    } else {
      onToast('error', '复制剪贴板失败');
    }
  };

  const handleLaunch = async (h: HighlightClip) => {
    try {
      const res = await api.launchCs2({
        demo_path: h.demo_path || h.demo_filename,
        start_tick: h.start_tick,
        player_name: h.player_name,
      });
      if (res.ok) {
        onToast('success', '已触发 CS2 播放该高光', res.message || res.command);
      } else {
        await copyToClipboard(res.command || buildCs2JumpCommand(h.demo_path, h.start_tick, h.player_name));
        onToast('warning', '未找到 CS2 可执行文件', '已自动复制控制台跳转命令到剪贴板');
      }
    } catch (err) {
      onToast('error', '启动 CS2 失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAdd = async (h: HighlightClip) => {
    setAddingId(h.id);
    try {
      await onAddClip(h);
    } finally {
      setAddingId(null);
    }
  };

  return (
    <div className="p-5 max-w-[1480px] mx-auto space-y-4">
      {/* Fragmovie Filter Panel */}
      <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 space-y-3.5">
        {/* Top Row: Player Search + Category Chips */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-full sm:w-[260px]">
            <User className="w-4 h-4 text-amber-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={playerQuery}
              onChange={(e) => setPlayerQuery(e.target.value)}
              placeholder="筛选我的高光 (输入玩家ID)..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
            />
          </div>

          <div className="flex items-center gap-1.5 flex-wrap flex-1">
            {CATEGORIES.map((c) => {
              const active = category === c.id;
              return (
                <button
                  key={c.id || 'all'}
                  onClick={() => setCategory(c.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                    active
                      ? 'bg-amber-500 text-[#0b0e14] border-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.3)]'
                      : 'bg-[#0b0e14] text-slate-300 border-slate-800 hover:border-slate-600'
                  }`}
                >
                  {c.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Quick Player Chips */}
        {topPlayers.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="text-slate-500 mr-1">常驻高光选手:</span>
            {topPlayers.map(([name, count]) => {
              const active = playerQuery.toLowerCase() === name.toLowerCase();
              return (
                <button
                  key={name}
                  onClick={() => setPlayerQuery(active ? '' : name)}
                  className={`px-2 py-0.5 rounded-full border transition-colors cursor-pointer ${
                    active
                      ? 'bg-amber-500/20 text-amber-300 border-amber-500/50 font-bold'
                      : 'bg-[#1b2232]/70 text-slate-300 border-slate-700/70 hover:border-slate-500'
                  }`}
                >
                  {name} <span className="font-mono-num text-slate-500 ml-0.5">{count}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Bottom Row: Weapon, Map, Hype Score Slider, Sort */}
        <div className="pt-3 border-t border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5">
              <Crosshair className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={weapon}
                onChange={(e) => setWeapon(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
              >
                <option value="">全部武器</option>
                {availableWeapons.map((w) => (
                  <option key={w} value={w}>
                    {formatWeaponName(w)}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <MapIcon className="w-3.5 h-3.5 text-slate-400" />
              <select
                value={mapFilter}
                onChange={(e) => setMapFilter(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
              >
                <option value="">全部地图</option>
                {availableMaps.map((m) => (
                  <option key={m} value={m}>
                    {m} ({getMapMeta(m).cnName})
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-800">
              <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
              <span className="text-xs text-slate-400 whitespace-nowrap">最低热度</span>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                value={minScore}
                onChange={(e) => setMinScore(Number(e.target.value))}
                className="w-24 esports-slider"
              />
              <span className="font-mono-num text-xs font-bold text-amber-300 w-7 text-right">
                {minScore}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-400 font-mono-num">
              命中 <strong className="text-amber-300">{filtered.length}</strong> / {highlights.length}
            </span>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as 'score' | 'kills' | 'round')}
              className="px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-200 focus:outline-none"
            >
              <option value="score">按热度评分排序</option>
              <option value="kills">按击杀数排序</option>
              <option value="round">按回合顺序排序</option>
            </select>

            {(playerQuery || category || weapon || mapFilter || minScore > 0) && (
              <button
                onClick={resetFilters}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-xs text-slate-300 border border-slate-700 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>重置</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Results Grid */}
      {loading && highlights.length === 0 ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
          <span className="text-xs">正在聚合全库高光片段...</span>
        </div>
      ) : highlights.length === 0 ? (
        <div className="rounded-2xl bg-[#121722] border border-dashed border-slate-700/80 py-20 px-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
            <Sparkles className="w-7 h-7 text-amber-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-100">暂未发现已解析的高光片段</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              前往「Demo 库」点击“解析高光”或“批量解析”，系统将自动识别五杀、四杀、残局与盲狙穿烟等精彩操作。
            </p>
          </div>
          <button
            onClick={onGoToLibrary}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer"
          >
            <Search className="w-4 h-4" />
            <span>前往 Demo 库解析录像</span>
          </button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl bg-[#121722] border border-slate-800 py-16 text-center space-y-3">
          <p className="text-xs text-slate-400">没有符合当前筛选条件的高光片段</p>
          <button
            onClick={resetFilters}
            className="px-3.5 py-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-xs text-amber-300 border border-slate-700 cursor-pointer"
          >
            清空筛选条件
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          {filtered.map((h) => {
            const mapMeta = getMapMeta(h.map_name);
            const tier = getScoreTier(h.score);
            const isQueued = queuedHighlightIds.has(h.id);
            const isAdding = addingId === h.id;

            return (
              <article
                key={h.id}
                className={`rounded-xl bg-[#1b2232]/75 border border-slate-700/75 hover:border-amber-500/50 p-4 flex flex-col justify-between gap-3.5 transition-all ${tier.glowClass}`}
              >
                {/* Card Top Header */}
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-mono-num font-black border ${tier.badgeClass}`}
                        >
                          <Flame className="w-3.5 h-3.5" />
                          {Math.round(h.score)} · {tier.label}
                        </span>

                        <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                          {formatCategoryLabel(h.category)}
                        </span>

                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${mapMeta.bgClass} ${mapMeta.borderClass} ${mapMeta.textClass}`}
                        >
                          {h.map_name || '未知地图'}
                        </span>

                        <span className="text-[11px] font-mono-num text-slate-400">
                          R{h.round_num}
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-slate-50 mt-2 leading-snug">
                        <span className="text-amber-400 mr-1.5">{h.player_name}</span>
                        <span>{h.title}</span>
                      </h3>
                    </div>

                    <div className="text-right shrink-0 font-mono-num">
                      <div className="text-xs font-bold text-slate-200">
                        {h.kill_count}K
                        {h.hs_count > 0 && (
                          <span className="text-red-400 ml-1">({h.hs_count} HS)</span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {formatShortSec(h.duration_sec)}
                      </div>
                    </div>
                  </div>

                  {/* Style Tags */}
                  {((h.tags && h.tags.length > 0) || (h.weapons && h.weapons.length > 0)) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {(h.tags || []).map((tag) => (
                        <span
                          key={tag}
                          className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-[#0b0e14] text-amber-200 border border-amber-500/30"
                        >
                          {formatTagLabel(tag)}
                        </span>
                      ))}
                      {(h.weapons || []).map((w) => (
                        <span
                          key={w}
                          className="px-2 py-0.5 rounded-md text-[10px] font-mono-num bg-[#121722] text-slate-300 border border-slate-700"
                        >
                          {formatWeaponName(w)}
                        </span>
                      ))}
                    </div>
                  )}

                  {/* Killfeed Strip */}
                  {h.kills && h.kills.length > 0 && (
                    <div className="rounded-lg bg-[#0b0e14]/70 border border-slate-800/90 p-2.5 flex flex-wrap gap-1.5">
                      {h.kills.map((k, idx) => (
                        <KillfeedRow
                          key={`${h.id}-k-${idx}`}
                          kill={k}
                          highlightPlayer={h.player_name}
                          compact
                        />
                      ))}
                    </div>
                  )}
                </div>

                {/* Footer: Meta & Quick Actions */}
                <div className="pt-2.5 border-t border-slate-800/90 flex flex-wrap items-center justify-between gap-2">
                  <div
                    className="text-[11px] font-mono-num text-slate-500 truncate max-w-[260px]"
                    title={`${h.demo_filename} | Tick ${h.start_tick} - ${h.end_tick}`}
                  >
                    Tick {h.start_tick} → {h.end_tick} · {h.demo_filename}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() =>
                        onOpenRadar({
                          demoId: h.demo_id,
                          demoFilename: h.demo_filename,
                          demoPath: h.demo_path,
                          mapName: h.map_name,
                          startTick: h.start_tick,
                          endTick: h.end_tick,
                          focusPlayer: h.player_name,
                          roundNum: h.round_num,
                          title: h.title,
                          highlight: h,
                        })
                      }
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black transition-colors cursor-pointer"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      <span>2D 预览</span>
                    </button>

                    <button
                      onClick={() => handleAdd(h)}
                      disabled={isAdding}
                      className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs font-bold border transition-colors cursor-pointer ${
                        isQueued
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/45'
                          : 'bg-[#121722] hover:bg-slate-800 text-slate-200 border-slate-700'
                      }`}
                    >
                      {isAdding ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isQueued ? (
                        <Check className="w-3.5 h-3.5" />
                      ) : (
                        <Plus className="w-3.5 h-3.5" />
                      )}
                      <span>{isQueued ? '已在清单' : '加入清单'}</span>
                    </button>

                    <button
                      onClick={() => handleCopyCmd(h)}
                      title="复制 CS2 控制台跳转命令"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#121722] hover:bg-slate-800 text-slate-300 border border-slate-700 text-xs cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制命令</span>
                    </button>

                    <button
                      onClick={() => handleLaunch(h)}
                      title="启动本地 CS2 直接播放此高光"
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#121722] hover:bg-sky-500/20 hover:text-sky-300 hover:border-sky-500/40 text-slate-300 border border-slate-700 text-xs cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>启动 CS2</span>
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
