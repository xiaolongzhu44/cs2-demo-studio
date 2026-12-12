import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Crosshair,
  Download,
  Dumbbell,
  Footprints,
  Loader2,
  MapPin,
  Play,
  Radar,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Target,
  TrendingUp,
  User,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  DemoSummary,
  MatchReviewResponse,
  RadarTarget,
  ReviewRound,
  ReviewTarget,
} from '../types';
import {
  buildCs2JumpCommand,
  copyToClipboard,
  downloadTextFile,
  formatWeaponName,
  getMapMeta,
  normalizeTeam,
} from '../utils/format';
import { SkillRadarChart } from '../components/SkillRadarChart';
import { MODE_COLORS, RoundRouteCanvas } from '../components/RoundRouteCanvas';

interface MatchReviewViewProps {
  demos: DemoSummary[];
  target: ReviewTarget | null;
  onSelectTarget: (target: ReviewTarget) => void;
  onOpenRadar: (target: RadarTarget) => void;
  onGoToLibrary: () => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

function scoreColorClass(score: number): string {
  if (score >= 82) return 'text-emerald-300 bg-emerald-500/15 border-emerald-500/40';
  if (score >= 66) return 'text-amber-300 bg-amber-500/15 border-amber-500/40';
  return 'text-red-300 bg-red-500/15 border-red-500/45';
}

function gradeBadgeClass(grade: string): string {
  const g = (grade || '').toUpperCase();
  if (g.startsWith('S')) {
    return 'from-red-500 via-amber-500 to-yellow-400 text-[#0b0e14] shadow-[0_0_24px_rgba(245,158,11,0.45)]';
  }
  if (g.startsWith('A')) {
    return 'from-amber-500 to-orange-500 text-[#0b0e14] shadow-[0_0_18px_rgba(245,158,11,0.3)]';
  }
  if (g.startsWith('B')) {
    return 'from-sky-500 to-cyan-400 text-[#0b0e14]';
  }
  return 'from-slate-600 to-slate-500 text-slate-50';
}

function dimensionLabel(dim: string): string {
  const map: Record<string, string> = {
    positioning: '选位站位',
    routing: '走位路线',
    movement: '行走方式',
    shooting: '开枪质量',
    counter_strafe: '急停控制',
  };
  return map[dim] || dim;
}

function priorityStyle(priority: string): {
  label: string;
  badge: string;
  border: string;
} {
  const p = (priority || '').toLowerCase();
  if (p === 'high') {
    return {
      label: '高优先级',
      badge: 'bg-red-500/20 text-red-300 border-red-500/50',
      border: 'border-l-red-500',
    };
  }
  if (p === 'medium') {
    return {
      label: '中优先级',
      badge: 'bg-amber-500/20 text-amber-300 border-amber-500/45',
      border: 'border-l-amber-500',
    };
  }
  return {
    label: '低优先级',
    badge: 'bg-sky-500/20 text-sky-300 border-sky-500/40',
    border: 'border-l-sky-400',
  };
}

interface MovementBarProps {
  run_pct: number;
  walk_pct: number;
  crouch_pct: number;
  air_pct: number;
  idle_pct: number;
}

const MovementStackedBar: React.FC<MovementBarProps> = ({
  run_pct,
  walk_pct,
  crouch_pct,
  air_pct,
  idle_pct,
}) => {
  const segments = [
    { key: 'run', pct: run_pct || 0 },
    { key: 'walk', pct: walk_pct || 0 },
    { key: 'crouch', pct: crouch_pct || 0 },
    { key: 'air', pct: air_pct || 0 },
    { key: 'idle', pct: idle_pct || 0 },
  ];

  return (
    <div className="space-y-2">
      <div className="h-2.5 rounded-full bg-[#0b0e14] overflow-hidden flex border border-slate-800">
        {segments.map((s) =>
          s.pct > 0 ? (
            <div
              key={s.key}
              style={{
                width: `${Math.max(1, s.pct)}%`,
                backgroundColor: MODE_COLORS[s.key].color,
              }}
              title={`${MODE_COLORS[s.key].label}: ${s.pct.toFixed(1)}%`}
            />
          ) : null,
        )}
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono-num">
        {segments.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1 text-slate-300">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: MODE_COLORS[s.key].color }}
            />
            <span className="text-slate-400">{MODE_COLORS[s.key].label}</span>
            <strong className="text-slate-100">{s.pct.toFixed(0)}%</strong>
          </span>
        ))}
      </div>
    </div>
  );
};

export const MatchReviewView: React.FC<MatchReviewViewProps> = ({
  demos,
  target,
  onSelectTarget,
  onOpenRadar,
  onGoToLibrary,
  onToast,
}) => {
  const [review, setReview] = useState<MatchReviewResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRoundNum, setSelectedRoundNum] = useState<number | null>(null);

  const roundSectionRef = useRef<HTMLDivElement | null>(null);

  // Sort parsed demos first in selector
  const sortedDemos = useMemo(
    () =>
      [...demos].sort((a, b) => {
        if (a.parsed !== b.parsed) return a.parsed ? -1 : 1;
        return b.id - a.id;
      }),
    [demos],
  );

  // Auto-select first parsed demo if no target yet
  useEffect(() => {
    if (!target && sortedDemos.length > 0) {
      onSelectTarget({ demoId: sortedDemos[0].id });
    }
  }, [target, sortedDemos, onSelectTarget]);

  const loadReview = useCallback(
    async (demoId: number, steamid?: string, force = false) => {
      setLoading(true);
      setError(null);
      try {
        const data = await api.getMatchReview(demoId, steamid, force);
        setReview(data);
        if (data.rounds && data.rounds.length > 0) {
          setSelectedRoundNum((prev) => {
            if (prev && data.rounds.some((r) => r.round_num === prev)) return prev;
            return data.rounds[0].round_num;
          });
        } else {
          setSelectedRoundNum(null);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setError(msg);
        setReview(null);
      } finally {
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    if (target?.demoId) {
      loadReview(target.demoId, target.steamid, false);
    }
  }, [target?.demoId, target?.steamid, loadReview]);

  const activeRound: ReviewRound | null = useMemo(() => {
    if (!review || !review.rounds.length) return null;
    return (
      review.rounds.find((r) => r.round_num === selectedRoundNum) ||
      review.rounds[0]
    );
  }, [review, selectedRoundNum]);

  const jumpToRound = (roundNum: number) => {
    setSelectedRoundNum(roundNum);
    roundSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleExportReport = async () => {
    if (!review) return;
    setExporting(true);
    try {
      const res = await api.exportReviewReport(
        review.demo_id,
        review.selected_player?.steamid,
      );
      downloadTextFile(res.filename, res.content, 'text/markdown;charset=utf-8');
      onToast('success', '复盘报告 (.md) 已导出', res.filename);
    } catch (err) {
      onToast(
        'error',
        '导出复盘报告失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setExporting(false);
    }
  };

  const handleCopyTickCmd = async (tick: number, label?: string) => {
    if (!review) return;
    const cmd = buildCs2JumpCommand(
      review.demo_path || review.demo_filename,
      Math.max(0, tick - Math.round((review.tickrate || 64) * 1.5)),
      review.selected_player?.name,
    );
    const ok = await copyToClipboard(cmd);
    if (ok) {
      onToast('success', label ? `已复制「${label}」跳转命令` : '已复制 CS2 复盘跳转命令', cmd);
    }
  };

  const handleLaunchCs2Round = async (round: ReviewRound) => {
    if (!review) return;
    const tick = round.freeze_end_tick || round.start_tick;
    try {
      const res = await api.launchCs2({
        demo_path: review.demo_path || review.demo_filename,
        start_tick: tick,
        player_name: review.selected_player?.name,
      });
      if (res.ok) {
        onToast('success', `正在启动 CS2 复盘第 ${round.round_num} 回合`, res.message || res.command);
      } else {
        await copyToClipboard(res.command || buildCs2JumpCommand(review.demo_path, tick, review.selected_player?.name));
        onToast('warning', '未检测到 CS2 客户端', '已自动复制控制台跳转命令到剪贴板');
      }
    } catch (err) {
      onToast('error', '启动 CS2 失败', err instanceof Error ? err.message : String(err));
    }
  };

  if (demos.length === 0) {
    return (
      <div className="p-5 max-w-[1100px] mx-auto">
        <div className="rounded-2xl bg-[#121722] border border-dashed border-slate-700/80 py-20 px-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/12 border border-amber-500/35 flex items-center justify-center mx-auto">
            <ClipboardCheck className="w-7 h-7 text-amber-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">暂无可复盘的 CS2 Demo</h2>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              请先扫描并导入本地 CS2 Source 2 录像文件，即可深度复盘每回合的选位、路线、静步/奔跑方式、开枪质量与急停移速！
            </p>
          </div>
          <button
            onClick={onGoToLibrary}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer"
          >
            <Sparkles className="w-4 h-4" />
            <span>前往 Demo 库</span>
          </button>
        </div>
      </div>
    );
  }

  const mapMeta = getMapMeta(review?.map_name);
  const stats = review?.summary?.stats;
  const scores = review?.summary?.scores;

  return (
    <div className="p-5 max-w-[1520px] mx-auto space-y-5">
      {/* Top Selector Bar */}
      <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          {/* Demo selector */}
          <div className="flex items-center gap-2 min-w-[240px] max-w-[380px] flex-1">
            <ClipboardCheck className="w-4 h-4 text-amber-400 shrink-0" />
            <select
              value={target?.demoId ?? ''}
              onChange={(e) => {
                const id = Number(e.target.value);
                if (id) onSelectTarget({ demoId: id });
              }}
              className="w-full px-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs text-slate-100 font-mono-num"
            >
              {sortedDemos.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.parsed ? '● ' : '○ '}
                  {d.map_name || 'unknown'} · {d.filename}
                </option>
              ))}
            </select>
          </div>

          {/* Player selector */}
          {review && review.players.length > 0 && (
            <div className="flex items-center gap-2 min-w-[220px]">
              <User className="w-4 h-4 text-sky-400 shrink-0" />
              <select
                value={review.selected_player?.steamid || ''}
                onChange={(e) => {
                  onSelectTarget({
                    demoId: review.demo_id,
                    steamid: e.target.value,
                  });
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs text-slate-100"
              >
                {review.players.map((p) => (
                  <option key={p.steamid} value={p.steamid}>
                    [{normalizeTeam(p.team)}] {p.name} ({p.kills}K / {p.deaths}D)
                  </option>
                ))}
              </select>
            </div>
          )}

          {review && (
            <span
              className={`hidden sm:inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border ${mapMeta.bgClass} ${mapMeta.borderClass} ${mapMeta.textClass}`}
            >
              {review.map_name} · {mapMeta.cnName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() =>
              target?.demoId && loadReview(target.demoId, target.steamid, true)
            }
            disabled={loading || !target?.demoId}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`} />
            <span>重新分析</span>
          </button>

          <button
            onClick={handleExportReport}
            disabled={!review || exporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black shadow-[0_0_16px_rgba(245,158,11,0.25)] cursor-pointer disabled:opacity-45"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5 stroke-[2.5]" />
            )}
            <span>导出复盘报告 (.md)</span>
          </button>
        </div>
      </div>

      {/* Loading / Error State */}
      {loading && (
        <div className="rounded-2xl bg-[#121722] border border-slate-800 py-24 flex flex-col items-center justify-center gap-3 text-slate-300">
          <Loader2 className="w-9 h-9 animate-spin text-amber-400" />
          <div className="text-sm font-bold">正在逐帧分析选位、路线、移动方式与急停质量...</div>
          <div className="text-xs text-slate-500">
            首次分析需读取全部开火 Tick 与速度矢量，完成后自动写入本地缓存秒开
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl bg-[#121722] border border-red-500/40 p-10 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />
          <div className="text-sm font-bold text-slate-100">比赛复盘分析失败</div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">{error}</p>
          <button
            onClick={() => target?.demoId && loadReview(target.demoId, target.steamid, true)}
            className="px-4 py-2 rounded-lg bg-amber-500 text-[#0b0e14] text-xs font-bold cursor-pointer"
          >
            重试分析
          </button>
        </div>
      )}

      {/* Loaded Review Content */}
      {!loading && !error && review && stats && scores && (
        <>
          {/* SECTION A: Overall Coaching Overview */}
          <section className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left: Overall Score + 5-Axis Radar */}
            <div className="xl:col-span-4 rounded-xl bg-[#121722] border border-slate-800/90 p-4 flex flex-col justify-between gap-3">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                    整场综合复盘评级
                  </div>
                  <div className="text-base font-black text-slate-50 mt-0.5 flex items-center gap-2">
                    <span>{review.selected_player?.name}</span>
                    <span className="text-xs font-mono-num font-normal text-slate-400">
                      共 {stats.rounds_played} 回合
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right">
                    <div className="font-mono-num text-2xl font-black text-amber-300 leading-none">
                      {Math.round(review.summary.overall_score)}
                    </div>
                    <div className="text-[10px] text-slate-500 mt-0.5">/ 100 分</div>
                  </div>
                  <div
                    className={`w-12 h-12 rounded-xl bg-gradient-to-br flex items-center justify-center font-black text-xl font-mono-num ${gradeBadgeClass(
                      review.summary.grade,
                    )}`}
                  >
                    {review.summary.grade}
                  </div>
                </div>
              </div>

              <SkillRadarChart scores={scores} />
            </div>

            {/* Middle: 4 Core KPI Cards */}
            <div className="xl:col-span-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* KPI 1: Counter-Strafe */}
              <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Zap className="w-4 h-4 text-amber-400" />
                    急停控制质量
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                      scores.counter_strafe,
                    )}`}
                  >
                    {Math.round(scores.counter_strafe)}分
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-mono-num text-2xl font-black text-amber-300">
                    {stats.counter_strafe_good_pct.toFixed(1)}%
                  </span>
                  <span className="text-[11px] text-slate-400">
                    合格 (完美 {stats.counter_strafe_perfect_pct.toFixed(0)}%)
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-800/80 text-[11px] font-mono-num">
                  <div className="text-slate-400">
                    平均首枪移速:{' '}
                    <strong className="text-slate-100">{stats.avg_first_shot_speed.toFixed(1)}</strong> u/s
                  </div>
                  <div className="text-slate-400">
                    急停耗时:{' '}
                    <strong className="text-slate-100">{Math.round(stats.avg_settle_ms)}</strong> ms
                  </div>
                  <div className="text-slate-400">
                    精准首枪:{' '}
                    <strong className="text-slate-100">{stats.precision_first_shots}</strong> 次
                  </div>
                  <div className="text-slate-400">
                    移动开枪:{' '}
                    <strong className={stats.moving_fire_count > 5 ? 'text-red-400' : 'text-slate-100'}>
                      {stats.moving_fire_count}
                    </strong>{' '}
                    次
                  </div>
                </div>
              </div>

              {/* KPI 2: Shooting Quality */}
              <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Crosshair className="w-4 h-4 text-red-400" />
                    开枪命中与爆头
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                      scores.shooting,
                    )}`}
                  >
                    {Math.round(scores.shooting)}分
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-mono-num text-2xl font-black text-sky-300">
                    {stats.hit_rate_pct.toFixed(1)}%
                  </span>
                  <span className="text-[11px] text-slate-400">
                    命中 · 爆头率 <strong className="text-red-300">{stats.hs_rate_pct.toFixed(0)}%</strong>
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 pt-2 border-t border-slate-800/80 text-[11px] font-mono-num">
                  <div className="text-slate-400">
                    总开火: <strong className="text-slate-100">{stats.total_shots}</strong> 发
                  </div>
                  <div className="text-slate-400">
                    击杀耗弹: <strong className="text-slate-100">{stats.avg_shots_per_kill.toFixed(1)}</strong> 发
                  </div>
                  <div className="text-slate-400">
                    蹲扫占比: <strong className="text-slate-100">{stats.crouch_spray_pct.toFixed(0)}%</strong>
                  </div>
                  <div className="text-slate-400">
                    致盲开火:{' '}
                    <strong className={stats.flashed_shots > 4 ? 'text-amber-300' : 'text-slate-100'}>
                      {stats.flashed_shots}
                    </strong>{' '}
                    发
                  </div>
                </div>
              </div>

              {/* KPI 3: Movement Mode Distribution */}
              <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 flex flex-col justify-between gap-2.5 sm:col-span-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                    <Footprints className="w-4 h-4 text-sky-400" />
                    全场行走方式分布 & 总移动里程
                  </span>
                  <span className="font-mono-num text-xs text-slate-300">
                    总计 <strong className="text-amber-300">{Math.round(stats.total_distance_m)} m</strong>
                  </span>
                </div>
                <MovementStackedBar
                  run_pct={stats.run_pct}
                  walk_pct={stats.walk_pct}
                  crouch_pct={stats.crouch_pct}
                  air_pct={stats.air_pct}
                  idle_pct={stats.idle_pct}
                />
              </div>

              {/* KPI 4: Survival & Positioning */}
              <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 sm:col-span-2 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-lg bg-sky-500/15 border border-sky-500/35 flex items-center justify-center shrink-0">
                    <MapPin className="w-4 h-4 text-sky-400" />
                  </div>
                  <div>
                    <div className="text-xs font-bold text-slate-200">生存与站位协同</div>
                    <div className="text-[11px] font-mono-num text-slate-400 mt-0.5">
                      存活率 <strong className="text-emerald-300">{stats.survival_rate.toFixed(0)}%</strong> · 首杀对枪{' '}
                      <strong className="text-slate-100">
                        {stats.opening_wins}/{stats.opening_duels}
                      </strong>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 font-mono-num text-xs">
                  <span
                    className={`px-2.5 py-1 rounded-lg border ${
                      stats.early_deaths >= 3
                        ? 'bg-red-500/15 text-red-300 border-red-500/40'
                        : 'bg-[#0b0e14] text-slate-300 border-slate-800'
                    }`}
                  >
                    过早阵亡 <strong>{stats.early_deaths}</strong>
                  </span>
                  <span
                    className={`px-2.5 py-1 rounded-lg border ${
                      stats.untraded_deaths >= 4
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-[#0b0e14] text-slate-300 border-slate-800'
                    }`}
                  >
                    无补枪阵亡 <strong>{stats.untraded_deaths}</strong>
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Strengths & Weaknesses */}
            <div className="xl:col-span-3 flex flex-col gap-3">
              <div className="flex-1 rounded-xl bg-[#121722] border border-emerald-500/30 p-4 space-y-2.5">
                <div className="text-xs font-black text-emerald-300 flex items-center gap-1.5">
                  <TrendingUp className="w-4 h-4" />
                  本场核心优势 (Strengths)
                </div>
                {review.summary.strengths.length === 0 ? (
                  <p className="text-xs text-slate-500">样本较少，尚无显著优势项</p>
                ) : (
                  <ul className="space-y-2">
                    {review.summary.strengths.map((s, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-200 leading-relaxed">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                        <span>{s}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="flex-1 rounded-xl bg-[#121722] border border-red-500/30 p-4 space-y-2.5">
                <div className="text-xs font-black text-red-300 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  待改进核心问题 (Weaknesses)
                </div>
                {review.summary.weaknesses.length === 0 ? (
                  <p className="text-xs text-slate-500">本场发挥稳健，未发现明显短板！</p>
                ) : (
                  <ul className="space-y-2">
                    {review.summary.weaknesses.map((w, i) => (
                      <li key={i} className="flex items-start gap-2 text-xs text-slate-200 leading-relaxed">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </section>

          {/* SECTION B: Actionable Coaching Suggestions */}
          <section className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-black text-slate-100 flex items-center gap-2">
                <Target className="w-4 h-4 text-amber-400" />
                针对性改进建议与训练处方 ({review.summary.suggestions.length})
              </h2>
              <span className="text-[11px] text-slate-500">
                点击回合徽章可直接跳转至下方逐回合路线与首枪明细
              </span>
            </div>

            {review.summary.suggestions.length === 0 ? (
              <div className="text-xs text-slate-400 py-4 text-center">
                各项指标均表现优异，继续保持当前竞技状态！
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                {review.summary.suggestions.map((sug) => {
                  const ps = priorityStyle(sug.priority);
                  return (
                    <div
                      key={sug.id}
                      className={`rounded-xl bg-[#0b0e14]/90 border border-slate-800 border-l-4 ${ps.border} p-4 space-y-2.5`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${ps.badge}`}>
                            {ps.label}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#1b2232] text-slate-300 border border-slate-700">
                            {dimensionLabel(sug.dimension)}
                          </span>
                          <h3 className="text-xs font-black text-slate-100">{sug.title}</h3>
                        </div>
                      </div>

                      <div className="text-[11px] text-amber-200/90 bg-amber-500/8 border border-amber-500/20 rounded-lg px-2.5 py-1.5 font-mono-num">
                        数据依据：{sug.evidence}
                      </div>

                      <p className="text-xs text-slate-300 leading-relaxed">{sug.advice}</p>

                      {sug.drill && (
                        <div className="flex items-start gap-1.5 text-[11px] text-sky-300 bg-sky-500/8 border border-sky-500/20 rounded-lg px-2.5 py-1.5">
                          <Dumbbell className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>训练处方：{sug.drill}</span>
                        </div>
                      )}

                      {sug.rounds && sug.rounds.length > 0 && (
                        <div className="flex items-center gap-1.5 flex-wrap pt-1">
                          <span className="text-[10px] text-slate-500">关联回合:</span>
                          {sug.rounds.map((rNum) => (
                            <button
                              key={rNum}
                              onClick={() => jumpToRound(rNum)}
                              className="px-2 py-0.5 rounded bg-[#1b2232] hover:bg-amber-500 hover:text-[#0b0e14] text-amber-300 border border-amber-500/35 text-[11px] font-mono-num font-bold transition-colors cursor-pointer"
                            >
                              R{rNum}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* SECTION C: Per-Round Deep Breakdown */}
          <section
            ref={roundSectionRef}
            className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black text-slate-100 flex items-center gap-2">
                <Activity className="w-4 h-4 text-amber-400" />
                逐回合深度复盘 ({review.rounds.length} 回合)
              </h2>
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-400" /> 优秀
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-amber-400" /> 正常
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-red-500" /> 急停失误/早亡提醒
                </span>
              </div>
            </div>

            {/* Horizontal Round Selector Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2">
              {review.rounds.map((r) => {
                const selected = activeRound?.round_num === r.round_num;
                const side = normalizeTeam(r.side);
                const hasAlert =
                  r.counter_strafe.bad_count > 0 ||
                  r.positioning.early_death ||
                  r.positioning.untraded_death;
                const scoreDot =
                  r.round_score >= 80
                    ? 'bg-emerald-400'
                    : r.round_score >= 62
                      ? 'bg-amber-400'
                      : 'bg-red-500';

                return (
                  <button
                    key={r.round_num}
                    onClick={() => setSelectedRoundNum(r.round_num)}
                    className={`relative shrink-0 min-w-[66px] px-2.5 py-2 rounded-lg border text-left transition-all cursor-pointer ${
                      selected
                        ? 'bg-amber-500/18 border-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.22)]'
                        : 'bg-[#0b0e14] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {hasAlert && (
                      <span
                        title="本回合存在急停失误或孤立早亡"
                        className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]"
                      />
                    )}
                    <div className="flex items-center gap-1.5">
                      <span className={`w-1.5 h-1.5 rounded-full ${scoreDot}`} />
                      <span className="font-mono-num text-xs font-black text-slate-100">
                        R{r.round_num}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] font-mono-num">
                      <span className={side === 'CT' ? 'text-[#38bdf8]' : 'text-[#fb923c]'}>
                        {side}
                      </span>
                      <span className={r.kills > 0 ? 'text-amber-300 font-bold' : 'text-slate-500'}>
                        {r.kills}K
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Round Split View */}
            {activeRound && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 pt-1">
                {/* Left Column: 2D Route Canvas + Round Actions */}
                <div className="xl:col-span-5 flex flex-col gap-3">
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono-num text-sm font-black text-amber-300">
                        第 {activeRound.round_num} 回合
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                          normalizeTeam(activeRound.side) === 'CT'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/40'
                            : 'bg-orange-500/15 text-orange-300 border-orange-500/40'
                        }`}
                      >
                        {normalizeTeam(activeRound.side)}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                          activeRound.survived
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-red-500/15 text-red-300'
                        }`}
                      >
                        {activeRound.survived ? '存活' : '阵亡'} ({activeRound.alive_sec.toFixed(0)}s)
                      </span>
                    </div>

                    <div className="flex items-center gap-2 font-mono-num text-xs">
                      <span className="text-slate-300">
                        <strong>{activeRound.kills}</strong> 杀 · <strong>{activeRound.damage}</strong> 伤
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded font-bold border ${scoreColorClass(
                          activeRound.round_score,
                        )}`}
                      >
                        {Math.round(activeRound.round_score)}分
                      </span>
                    </div>
                  </div>

                  <RoundRouteCanvas
                    mapName={review.map_name}
                    roundNum={activeRound.round_num}
                    bounds={activeRound.routing.bounds}
                    path={activeRound.routing.path}
                    events={activeRound.routing.events}
                    onClickEventTick={(tick, label) => handleCopyTickCmd(tick, label)}
                  />

                  {/* Round Action Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      onClick={() =>
                        onOpenRadar({
                          demoId: review.demo_id,
                          demoFilename: review.demo_filename,
                          demoPath: review.demo_path,
                          mapName: review.map_name,
                          startTick: activeRound.freeze_end_tick || activeRound.start_tick,
                          endTick: activeRound.end_tick,
                          tickrate: review.tickrate,
                          focusPlayer: review.selected_player?.name,
                          roundNum: activeRound.round_num,
                          title: `${review.selected_player?.name} · 第 ${activeRound.round_num} 回合复盘`,
                        })
                      }
                      className="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      <span>2D 雷达回放本回合</span>
                    </button>

                    <button
                      onClick={() =>
                        handleCopyTickCmd(
                          activeRound.freeze_end_tick || activeRound.start_tick,
                          `第 ${activeRound.round_num} 回合`,
                        )
                      }
                      className="py-2 px-3 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制复盘跳转命令</span>
                    </button>

                    <button
                      onClick={() => handleLaunchCs2Round(activeRound)}
                      className="py-2 px-3 rounded-lg bg-[#1b2232] hover:bg-sky-500/20 hover:text-sky-300 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>启动 CS2 复盘</span>
                    </button>
                  </div>

                  {/* Round Issues & Suggestions */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 space-y-2.5">
                    <div className="text-xs font-bold text-slate-200">
                      本回合问题 & 改进建议
                    </div>
                    {activeRound.issues.length === 0 && activeRound.suggestions.length === 0 ? (
                      <div className="text-xs text-emerald-400 flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>本回合执行干净利落，无明显失误！</span>
                      </div>
                    ) : (
                      <div className="space-y-1.5 text-xs">
                        {activeRound.issues.map((issue, idx) => (
                          <div
                            key={`iss-${idx}`}
                            className="flex items-start gap-1.5 text-red-300"
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            <span>{issue}</span>
                          </div>
                        ))}
                        {activeRound.suggestions.map((sg, idx) => (
                          <div
                            key={`sug-${idx}`}
                            className="flex items-start gap-1.5 text-amber-200"
                          >
                            <Sparkles className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-400" />
                            <span>{sg}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Column: 5-Dimension Per-Round Breakdown Cards */}
                <div className="xl:col-span-7 space-y-3">
                  {/* 1. Positioning */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-black text-slate-100 flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-sky-400" />
                        1. 选位与站位
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                          activeRound.positioning.score,
                        )}`}
                      >
                        {Math.round(activeRound.positioning.score)}分
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px]">
                      <span className="px-2 py-0.5 rounded bg-[#1b2232] text-slate-200 border border-slate-700 font-semibold">
                        区域: {activeRound.positioning.primary_zone || '全图游走'}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/35 font-semibold">
                        状态: {activeRound.positioning.exposure_label}
                      </span>
                      {activeRound.positioning.first_contact_sec !== null && (
                        <span className="px-2 py-0.5 rounded bg-[#121722] text-slate-300 border border-slate-800 font-mono-num">
                          首次接敌: {activeRound.positioning.first_contact_sec.toFixed(1)}s
                        </span>
                      )}
                      {activeRound.positioning.nearest_teammate_dist_m !== null && (
                        <span className="px-2 py-0.5 rounded bg-[#121722] text-slate-300 border border-slate-800 font-mono-num">
                          最近队友: {activeRound.positioning.nearest_teammate_dist_m.toFixed(1)}m
                        </span>
                      )}
                      {activeRound.positioning.early_death && (
                        <span className="px-2 py-0.5 rounded bg-red-500/20 text-red-300 border border-red-500/45 font-bold">
                          过早阵亡
                        </span>
                      )}
                      {activeRound.positioning.untraded_death && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/45 font-bold">
                          无队友补枪
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {activeRound.positioning.summary}
                    </p>
                  </div>

                  {/* 2. Movement & Routing */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-black text-slate-100 flex items-center gap-1.5">
                        <Footprints className="w-3.5 h-3.5 text-amber-400" />
                        2. 行走路线与移动方式
                      </div>
                      <div className="flex items-center gap-1.5">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                            activeRound.routing.score,
                          )}`}
                        >
                          路线 {Math.round(activeRound.routing.score)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                            activeRound.movement.score,
                          )}`}
                        >
                          移动 {Math.round(activeRound.movement.score)}
                        </span>
                      </div>
                    </div>

                    <MovementStackedBar
                      run_pct={activeRound.movement.run_pct}
                      walk_pct={activeRound.movement.walk_pct}
                      crouch_pct={activeRound.movement.crouch_pct}
                      air_pct={activeRound.movement.air_pct}
                      idle_pct={activeRound.movement.idle_pct}
                    />

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono-num text-slate-400">
                      <span>
                        里程 <strong className="text-slate-100">{activeRound.routing.distance_m.toFixed(1)}m</strong>
                      </span>
                      <span>
                        均速 <strong className="text-slate-100">{Math.round(activeRound.movement.avg_speed)}</strong> u/s
                      </span>
                      <span>
                        最高 <strong className="text-slate-100">{Math.round(activeRound.movement.max_speed)}</strong> u/s
                      </span>
                      <span>
                        静止 <strong className="text-slate-100">{activeRound.routing.idle_sec.toFixed(1)}s</strong>
                      </span>
                      <span>
                        回撤率{' '}
                        <strong className="text-slate-100">
                          {Math.round(activeRound.routing.backtrack_ratio * 100)}%
                        </strong>
                      </span>
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {activeRound.routing.summary} {activeRound.movement.summary}
                    </p>
                  </div>

                  {/* 3. Shooting Quality */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-black text-slate-100 flex items-center gap-1.5">
                        <Crosshair className="w-3.5 h-3.5 text-red-400" />
                        3. 开枪质量与控枪节奏
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                          activeRound.shooting.score,
                        )}`}
                      >
                        {Math.round(activeRound.shooting.score)}分
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num">
                      <span className="px-2 py-0.5 rounded bg-[#121722] border border-slate-800 text-slate-200">
                        开火 {activeRound.shooting.shots} · 命中 {activeRound.shooting.hits} ({activeRound.shooting.hit_rate_pct.toFixed(1)}%)
                      </span>
                      <span className="px-2 py-0.5 rounded bg-red-500/12 border border-red-500/30 text-red-300">
                        爆头击杀 {activeRound.shooting.hs_kills}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-[#1b2232] border border-slate-700 text-slate-300">
                        单点 {activeRound.shooting.tap_burst_spray?.tap ?? 0} / 短点{' '}
                        {activeRound.shooting.tap_burst_spray?.burst ?? 0} / 扫射{' '}
                        {activeRound.shooting.tap_burst_spray?.spray ?? 0}
                      </span>
                      {activeRound.shooting.flashed_shots > 0 && (
                        <span className="px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/35 text-amber-300">
                          致盲开火 {activeRound.shooting.flashed_shots}
                        </span>
                      )}
                      {activeRound.shooting.air_shots > 0 && (
                        <span className="px-2 py-0.5 rounded bg-orange-500/15 border border-orange-500/35 text-orange-300">
                          空中开火 {activeRound.shooting.air_shots}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 leading-relaxed">
                      {activeRound.shooting.summary}
                    </p>
                  </div>

                  {/* 4. Counter-Strafe Quality & First-Shot Detail Table */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs font-black text-slate-100 flex items-center gap-1.5">
                        <Zap className="w-3.5 h-3.5 text-amber-400" />
                        4. 急停质量与精准武器首枪明细
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-bold border ${scoreColorClass(
                          activeRound.counter_strafe.score,
                        )}`}
                      >
                        {Math.round(activeRound.counter_strafe.score)}分
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] font-mono-num text-slate-400">
                      <span>
                        合格率{' '}
                        <strong className="text-amber-300">
                          {activeRound.counter_strafe.good_pct.toFixed(0)}%
                        </strong>
                      </span>
                      <span>
                        完美 <strong className="text-emerald-300">{activeRound.counter_strafe.perfect_count}</strong> / 合格{' '}
                        <strong className="text-sky-300">{activeRound.counter_strafe.good_count}</strong> / 失误{' '}
                        <strong className="text-red-400">{activeRound.counter_strafe.bad_count}</strong>
                      </span>
                      <span>
                        首枪均速{' '}
                        <strong className="text-slate-100">
                          {activeRound.counter_strafe.avg_first_shot_speed.toFixed(1)}
                        </strong>{' '}
                        u/s
                      </span>
                      <span>
                        急停耗时{' '}
                        <strong className="text-slate-100">
                          {Math.round(activeRound.counter_strafe.avg_settle_ms)}
                        </strong>{' '}
                        ms
                      </span>
                    </div>

                    <p className="text-xs text-slate-400 leading-relaxed">
                      {activeRound.counter_strafe.summary}
                    </p>

                    {activeRound.counter_strafe.shots_detail.length > 0 ? (
                      <div className="rounded-lg border border-slate-800/90 overflow-hidden">
                        <div className="max-h-[210px] overflow-y-auto">
                          <table className="w-full text-[11px] font-mono-num text-left border-collapse">
                            <thead className="sticky top-0 bg-[#121722] text-slate-400 border-b border-slate-800">
                              <tr>
                                <th className="py-1.5 px-2.5">时间 / Tick</th>
                                <th className="py-1.5 px-2">武器</th>
                                <th className="py-1.5 px-2 text-right">移速 / 阈值</th>
                                <th className="py-1.5 px-2 text-center">判定</th>
                                <th className="py-1.5 px-2 text-center">结果</th>
                                <th className="py-1.5 px-2 text-right">跳转</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/60">
                              {activeRound.counter_strafe.shots_detail.map((shot, idx) => {
                                const badge =
                                  shot.rating === 'perfect'
                                    ? {
                                        txt: '完美急停',
                                        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40',
                                      }
                                    : shot.rating === 'good'
                                      ? {
                                          txt: '合格',
                                          cls: 'bg-sky-500/15 text-sky-300 border-sky-500/40',
                                        }
                                      : {
                                          txt: '移动开枪',
                                          cls: 'bg-red-500/20 text-red-300 border-red-500/50',
                                        };

                                return (
                                  <tr
                                    key={`${shot.tick}-${idx}`}
                                    onClick={() =>
                                      handleCopyTickCmd(
                                        shot.tick,
                                        `R${activeRound.round_num} ${formatWeaponName(shot.weapon)} 首枪`,
                                      )
                                    }
                                    title="点击复制该开枪时刻的 demo_gototick 跳转命令"
                                    className="hover:bg-[#1b2232]/70 transition-colors cursor-pointer"
                                  >
                                    <td className="py-1.5 px-2.5 text-slate-300">
                                      {shot.time_sec.toFixed(1)}s{' '}
                                      <span className="text-slate-500">#{shot.tick}</span>
                                    </td>
                                    <td className="py-1.5 px-2 text-slate-200 font-semibold">
                                      {formatWeaponName(shot.weapon)}
                                      {shot.crouched && (
                                        <span className="ml-1 text-[9px] text-purple-300">蹲</span>
                                      )}
                                      {shot.airborne && (
                                        <span className="ml-1 text-[9px] text-orange-300">空</span>
                                      )}
                                    </td>
                                    <td className="py-1.5 px-2 text-right">
                                      <span
                                        className={
                                          shot.speed > shot.threshold
                                            ? 'text-red-300 font-bold'
                                            : 'text-emerald-300'
                                        }
                                      >
                                        {shot.speed.toFixed(1)}
                                      </span>
                                      <span className="text-slate-600"> / {shot.threshold.toFixed(0)}</span>
                                    </td>
                                    <td className="py-1.5 px-2 text-center">
                                      <span
                                        className={`px-1.5 py-0.5 rounded text-[10px] font-sans font-bold border ${badge.cls}`}
                                      >
                                        {badge.txt}
                                      </span>
                                    </td>
                                    <td className="py-1.5 px-2 text-center font-sans">
                                      {shot.kill ? (
                                        <span className="text-amber-300 font-bold">击杀</span>
                                      ) : shot.hit ? (
                                        <span className="text-emerald-300">命中</span>
                                      ) : (
                                        <span className="text-slate-600">未中</span>
                                      )}
                                    </td>
                                    <td className="py-1.5 px-2 text-right text-slate-400">
                                      <Copy className="w-3 h-3 inline hover:text-amber-400" />
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ) : (
                      <div className="text-[11px] text-slate-500 py-1">
                        本回合无精准武器首枪样本
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
