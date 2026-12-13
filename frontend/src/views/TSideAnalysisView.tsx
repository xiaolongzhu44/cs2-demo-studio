import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Award,
  CheckCircle2,
  Compass,
  Copy,
  Crosshair,
  Download,
  Flame,
  Loader2,
  Play,
  Radar,
  RefreshCw,
  ShieldAlert,
  Skull,
  Sparkles,
  Target,
  TrendingDown,
  TrendingUp,
  Users,
} from 'lucide-react';
import { api } from '../api';
import type {
  DemoSummary,
  RadarTarget,
  TSideAnalysisResponse,
  TSidePlayerSummary,
  TSideRoleCounts,
  TSideRound,
} from '../types';
import {
  buildCs2JumpCommand,
  copyToClipboard,
  downloadTextFile,
  getMapMeta,
} from '../utils/format';
import { ROLE_META, TSideRoundMapCanvas } from '../components/TSideRoundMapCanvas';

interface TSideAnalysisViewProps {
  demos: DemoSummary[];
  demoId: number | null;
  onSelectDemoId: (demoId: number) => void;
  onOpenRadar: (target: RadarTarget) => void;
  onGoToLibrary: () => void;
  onToast: (
    type: 'success' | 'error' | 'info' | 'warning',
    title: string,
    description?: string,
  ) => void;
}

function getVerdictStyle(level: string, label?: string): {
  label: string;
  badgeClass: string;
  barColor: string;
  cardBorder: string;
} {
  switch (level) {
    case 'elite_lurker':
      return {
        label: label || '黄金自由人',
        badgeClass:
          'bg-gradient-to-r from-emerald-500/20 to-amber-500/20 text-emerald-300 border-emerald-400/50 shadow-[0_0_12px_rgba(16,185,129,0.2)]',
        barColor: 'bg-emerald-400',
        cardBorder: 'border-emerald-500/45',
      };
    case 'solid_lurker':
      return {
        label: label || '合格自由人',
        badgeClass: 'bg-sky-500/18 text-sky-300 border-sky-500/45',
        barColor: 'bg-sky-400',
        cardBorder: 'border-sky-500/40',
      };
    case 'disconnected':
      return {
        label: label || '脱节隐患',
        badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
        barColor: 'bg-amber-400',
        cardBorder: 'border-amber-500/45',
      };
    case 'tumor':
      return {
        label: label || '严重脱离 · 团队瘤子',
        badgeClass:
          'bg-red-500/22 text-red-200 border-red-500/65 shadow-[0_0_14px_rgba(239,68,68,0.28)]',
        barColor: 'bg-red-500',
        cardBorder: 'border-red-500/55',
      };
    default:
      return {
        label: label || '主力大部队',
        badgeClass: 'bg-slate-700/40 text-slate-300 border-slate-600/60',
        barColor: 'bg-slate-500',
        cardBorder: 'border-slate-700/80',
      };
  }
}

function tumorBarColor(index: number): string {
  if (index >= 70) return 'bg-red-500';
  if (index >= 50) return 'bg-amber-400';
  if (index >= 28) return 'bg-sky-400';
  return 'bg-emerald-400';
}

function scoreTextColor(score: number): string {
  if (score >= 72) return 'text-emerald-300';
  if (score >= 52) return 'text-amber-300';
  return 'text-red-300';
}

const RoleStackedBar: React.FC<{ counts: TSideRoleCounts; total: number }> = ({
  counts,
  total,
}) => {
  const denom = Math.max(
    1,
    total ||
      counts.entry + counts.trade + counts.support + counts.lurker + counts.flex,
  );
  const items: { key: keyof TSideRoleCounts; val: number }[] = [
    { key: 'entry', val: counts.entry || 0 },
    { key: 'trade', val: counts.trade || 0 },
    { key: 'support', val: counts.support || 0 },
    { key: 'lurker', val: counts.lurker || 0 },
    { key: 'flex', val: counts.flex || 0 },
  ];

  return (
    <div className="space-y-1.5">
      <div className="h-2 rounded-full bg-[#0b0e14] overflow-hidden flex border border-slate-800">
        {items.map((it) =>
          it.val > 0 ? (
            <div
              key={it.key}
              style={{
                width: `${(it.val / denom) * 100}%`,
                backgroundColor: ROLE_META[it.key].color,
              }}
              title={`${ROLE_META[it.key].label}: ${it.val} 回合`}
            />
          ) : null,
        )}
      </div>
      <div className="flex flex-wrap gap-x-2.5 gap-y-0.5 text-[10px] font-mono-num text-slate-400">
        {items
          .filter((it) => it.val > 0)
          .map((it) => (
            <span key={it.key} className="inline-flex items-center gap-1">
              <span
                className="w-1.5 h-1.5 rounded-full"
                style={{ backgroundColor: ROLE_META[it.key].color }}
              />
              <span>{ROLE_META[it.key].label}</span>
              <strong className="text-slate-200">{it.val}</strong>
            </span>
          ))}
      </div>
    </div>
  );
};

export const TSideAnalysisView: React.FC<TSideAnalysisViewProps> = ({
  demos,
  demoId,
  onSelectDemoId,
  onOpenRadar,
  onGoToLibrary,
  onToast,
}) => {
  const [data, setData] = useState<TSideAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [halfFilter, setHalfFilter] = useState<0 | 1 | 2>(0);
  const [selectedPlayerKey, setSelectedPlayerKey] = useState<string | null>(null);
  const [selectedRoundNum, setSelectedRoundNum] = useState<number | null>(null);

  const playerPanelRef = useRef<HTMLDivElement | null>(null);
  const roundSectionRef = useRef<HTMLDivElement | null>(null);

  const sortedDemos = useMemo(
    () =>
      [...demos].sort((a, b) => {
        if (a.parsed !== b.parsed) return a.parsed ? -1 : 1;
        return b.id - a.id;
      }),
    [demos],
  );

  useEffect(() => {
    if (!demoId && sortedDemos.length > 0) {
      onSelectDemoId(sortedDemos[0].id);
    }
  }, [demoId, sortedDemos, onSelectDemoId]);

  const loadAnalysis = useCallback(async (id: number, force = false) => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.getTSideAnalysis(id, force);
      setData(res);
      setHalfFilter(0);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (demoId) {
      loadAnalysis(demoId, false);
    }
  }, [demoId, loadAnalysis]);

  const availableHalves = useMemo(() => {
    if (!data) return [];
    const set = new Set<number>();
    data.rounds.forEach((r) => set.add(r.half));
    return Array.from(set).sort((a, b) => a - b);
  }, [data]);

  const filteredPlayers = useMemo(() => {
    if (!data) return [];
    return data.players
      .filter((p) => (halfFilter === 0 ? true : p.half === halfFilter))
      .sort(
        (a, b) =>
          b.lurk_rounds - a.lurk_rounds ||
          b.tumor_index - a.tumor_index ||
          b.t_rounds - a.t_rounds,
      );
  }, [data, halfFilter]);

  const filteredRounds = useMemo(() => {
    if (!data) return [];
    return data.rounds.filter((r) => (halfFilter === 0 ? true : r.half === halfFilter));
  }, [data, halfFilter]);

  const filteredAlerts = useMemo(() => {
    if (!data) return [];
    return (data.team_summary?.tumor_alert_players || []).filter((a) =>
      halfFilter === 0 ? true : a.half === halfFilter,
    );
  }, [data, halfFilter]);

  // Keep selected player valid when data or halfFilter changes
  useEffect(() => {
    if (filteredPlayers.length === 0) {
      setSelectedPlayerKey(null);
      return;
    }
    const exists = filteredPlayers.some(
      (p) => `${p.steamid}-${p.half}` === selectedPlayerKey,
    );
    if (!exists) {
      setSelectedPlayerKey(`${filteredPlayers[0].steamid}-${filteredPlayers[0].half}`);
    }
  }, [filteredPlayers, selectedPlayerKey]);

  // Keep selected round valid
  useEffect(() => {
    if (filteredRounds.length === 0) {
      setSelectedRoundNum(null);
      return;
    }
    if (!filteredRounds.some((r) => r.round_num === selectedRoundNum)) {
      const firstLurk = filteredRounds.find((r) => r.has_lurker);
      setSelectedRoundNum((firstLurk || filteredRounds[0]).round_num);
    }
  }, [filteredRounds, selectedRoundNum]);

  const activePlayer: TSidePlayerSummary | null = useMemo(() => {
    if (!filteredPlayers.length) return null;
    return (
      filteredPlayers.find((p) => `${p.steamid}-${p.half}` === selectedPlayerKey) ||
      filteredPlayers[0]
    );
  }, [filteredPlayers, selectedPlayerKey]);

  const activeRound: TSideRound | null = useMemo(() => {
    if (!filteredRounds.length) return null;
    return (
      filteredRounds.find((r) => r.round_num === selectedRoundNum) ||
      filteredRounds[0]
    );
  }, [filteredRounds, selectedRoundNum]);

  const jumpToPlayer = (steamid: string, half: number) => {
    setSelectedPlayerKey(`${steamid}-${half}`);
    playerPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const jumpToRound = (roundNum: number) => {
    // If round belongs to another half, reset half filter so it is visible
    if (data && !filteredRounds.some((r) => r.round_num === roundNum)) {
      setHalfFilter(0);
    }
    setSelectedRoundNum(roundNum);
    roundSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleExportReport = async () => {
    if (!data) return;
    setExporting(true);
    try {
      const res = await api.exportTSideReport(data.demo_id);
      downloadTextFile(res.filename, res.content, 'text/markdown;charset=utf-8');
      onToast('success', 'T 侧自由人分析报告 (.md) 已导出', res.filename);
    } catch (err) {
      onToast(
        'error',
        '导出报告失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setExporting(false);
    }
  };

  const handleCopyRoundCmd = async (round: TSideRound) => {
    if (!data) return;
    const focusPlayer = round.lurker_names?.[0] || round.player_roles?.[0]?.name;
    const cmd = buildCs2JumpCommand(
      data.demo_path || data.demo_filename,
      round.freeze_end_tick || round.start_tick,
      focusPlayer,
    );
    const ok = await copyToClipboard(cmd);
    if (ok) onToast('success', `已复制 R${round.round_num} CS2 复盘跳转命令`, cmd);
  };

  const handleLaunchRoundCs2 = async (round: TSideRound) => {
    if (!data) return;
    const focusPlayer = round.lurker_names?.[0] || round.player_roles?.[0]?.name;
    const tick = round.freeze_end_tick || round.start_tick;
    try {
      const res = await api.launchCs2({
        demo_path: data.demo_path || data.demo_filename,
        start_tick: tick,
        player_name: focusPlayer,
      });
      if (res.ok) {
        onToast('success', `正在启动 CS2 复盘第 ${round.round_num} 回合`, res.message || res.command);
      } else {
        await copyToClipboard(
          res.command || buildCs2JumpCommand(data.demo_path, tick, focusPlayer),
        );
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
            <Compass className="w-7 h-7 text-amber-400" />
          </div>
          <div>
            <h2 className="text-base font-bold text-slate-100">暂无可分析的 CS2 Demo</h2>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              请先扫描并导入本地 CS2 录像，系统将自动识别每回合 T 侧进攻角色（突破/补枪/支援/自由人）并鉴定走单玩家是「黄金自由人」还是「团队瘤子」。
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

  const mapMeta = getMapMeta(data?.map_name);
  const team = data?.team_summary;

  // Filtered half aggregate stats
  const halfRoundCount = filteredRounds.length;
  const halfWinsCount = filteredRounds.filter((r) => r.t_won).length;
  const halfWinRate =
    halfRoundCount > 0 ? (halfWinsCount / halfRoundCount) * 100 : data?.t_win_rate ?? 0;

  const lurkRoundsFiltered = filteredRounds.filter((r) => r.has_lurker);
  const nonLurkRoundsFiltered = filteredRounds.filter((r) => !r.has_lurker);
  const displayLurkWinRate =
    halfFilter === 0 && team
      ? team.lurk_team_win_rate
      : lurkRoundsFiltered.length > 0
        ? (lurkRoundsFiltered.filter((r) => r.t_won).length / lurkRoundsFiltered.length) * 100
        : 0;
  const displayNonLurkWinRate =
    halfFilter === 0 && team
      ? team.non_lurk_team_win_rate
      : nonLurkRoundsFiltered.length > 0
        ? (nonLurkRoundsFiltered.filter((r) => r.t_won).length / nonLurkRoundsFiltered.length) *
          100
        : 0;

  const roundLurkers = activeRound
    ? activeRound.player_roles.filter((p) => p.is_lurker)
    : [];

  return (
    <div className="p-5 max-w-[1520px] mx-auto space-y-5">
      {/* Top Control Bar */}
      <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
          <div className="flex items-center gap-2 min-w-[240px] max-w-[380px] flex-1">
            <Compass className="w-4 h-4 text-amber-400 shrink-0" />
            <select
              value={demoId ?? ''}
              onChange={(e) => {
                const id = Number(e.target.value);
                if (id) onSelectDemoId(id);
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

          {/* Half Filter Pills */}
          <div className="inline-flex rounded-lg bg-[#0b0e14] border border-slate-700/80 p-0.5 text-xs">
            <button
              onClick={() => setHalfFilter(0)}
              className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                halfFilter === 0
                  ? 'bg-amber-500 text-[#0b0e14] font-black'
                  : 'text-slate-400 hover:text-slate-100'
              }`}
            >
              全部 T 回合
            </button>
            {availableHalves.includes(1) && (
              <button
                onClick={() => setHalfFilter(1)}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                  halfFilter === 1
                    ? 'bg-amber-500 text-[#0b0e14] font-black'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                上半场 T
              </button>
            )}
            {availableHalves.includes(2) && (
              <button
                onClick={() => setHalfFilter(2)}
                className={`px-2.5 py-1.5 rounded-md font-semibold transition-colors cursor-pointer ${
                  halfFilter === 2
                    ? 'bg-amber-500 text-[#0b0e14] font-black'
                    : 'text-slate-400 hover:text-slate-100'
                }`}
              >
                下半场 T
              </button>
            )}
          </div>

          {data && (
            <span
              className={`hidden sm:inline-flex items-center px-2.5 py-1 rounded-lg text-xs font-bold border ${mapMeta.bgClass} ${mapMeta.borderClass} ${mapMeta.textClass}`}
            >
              {data.map_name} · {mapMeta.cnName}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => demoId && loadAnalysis(demoId, true)}
            disabled={loading || !demoId}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-45"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-amber-400' : ''}`} />
            <span>重新分析</span>
          </button>

          <button
            onClick={handleExportReport}
            disabled={!data || exporting}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black shadow-[0_0_16px_rgba(245,158,11,0.25)] cursor-pointer disabled:opacity-45"
          >
            {exporting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Download className="w-3.5 h-3.5 stroke-[2.5]" />
            )}
            <span>导出 T 侧分析报告 (.md)</span>
          </button>
        </div>
      </div>

      {/* Loading / Error */}
      {loading && (
        <div className="rounded-2xl bg-[#121722] border border-slate-800 py-24 flex flex-col items-center justify-center gap-3 text-slate-300">
          <Loader2 className="w-9 h-9 animate-spin text-amber-400" />
          <div className="text-sm font-bold">
            正在聚类全队 T 侧大部队走位、识别进攻角色与自由人作用...
          </div>
          <div className="text-xs text-slate-500">
            计算与大部队间距、CT 锚点牵制数、同步延迟与瘤子指数，完成后自动写入缓存
          </div>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl bg-[#121722] border border-red-500/40 p-10 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />
          <div className="text-sm font-bold text-slate-100">T 侧角色与自由人分析失败</div>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">{error}</p>
          <button
            onClick={() => demoId && loadAnalysis(demoId, true)}
            className="px-4 py-2 rounded-lg bg-amber-500 text-[#0b0e14] text-xs font-bold cursor-pointer"
          >
            重试分析
          </button>
        </div>
      )}

      {/* Main Content */}
      {!loading && !error && data && team && (
        <>
          {/* SECTION A: Team T-Side Overview & Tumor Alert Banner */}
          <section className="space-y-3.5">
            {/* Tumor Alert Banner */}
            {filteredAlerts.length > 0 ? (
              <div className="rounded-xl bg-gradient-to-r from-red-950/75 via-[#1b1218] to-[#121722] border border-red-500/55 p-4 shadow-[0_0_24px_rgba(239,68,68,0.16)] space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-red-500/20 border border-red-500/50 flex items-center justify-center shrink-0">
                      <ShieldAlert className="w-5 h-5 text-red-400" />
                    </div>
                    <div>
                      <div className="text-sm font-black text-red-200 flex items-center gap-2">
                        <span>瘤子鉴定警报 · 检测到严重脱节走单行为</span>
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-mono-num bg-red-500/25 text-red-200 border border-red-400/40">
                          {filteredAlerts.length} 名警告
                        </span>
                      </div>
                      <p className="text-xs text-red-200/75 mt-0.5">
                        以下选手在 T 侧走单时与正面大部队严重脱节、缺乏牵制或高发保枪垃圾杀，建议重点复盘其走单回合！
                      </p>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                  {filteredAlerts.map((al) => (
                    <button
                      key={`${al.steamid}-${al.half}`}
                      onClick={() => jumpToPlayer(al.steamid, al.half)}
                      className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#0b0e14]/85 hover:bg-[#121722] border border-red-500/40 text-left transition-colors cursor-pointer"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-black text-red-200">{al.name}</span>
                          <span className="px-1.5 py-0.5 rounded text-[10px] bg-slate-800 text-slate-300 font-mono-num">
                            {al.half === 1 ? '上半场 T' : '下半场 T'}
                          </span>
                          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-red-500/20 text-red-300 border border-red-500/45">
                            {al.verdict}
                          </span>
                        </div>
                        <p className="text-[11px] text-slate-300 leading-relaxed">{al.reason}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono-num text-lg font-black text-red-400 leading-none">
                          {Math.round(al.tumor_index)}
                        </div>
                        <div className="text-[10px] text-slate-500 mt-0.5">瘤子指数</div>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="rounded-xl bg-emerald-950/35 border border-emerald-500/35 px-4 py-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                  <span className="text-xs font-bold text-emerald-200">
                    本场未发现严重脱离大部队的团队瘤子 · T 侧走单与大部队协同处于健康区间
                  </span>
                </div>
                <span className="text-[11px] font-mono-num text-emerald-300/80 shrink-0">
                  {halfRoundCount} 个 T 回合已检测
                </span>
              </div>
            )}

            {/* Overview KPI Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-12 gap-3.5">
              {/* KPI 1: T-Side Win Rate */}
              <div className="xl:col-span-3 rounded-xl bg-[#121722] border border-slate-800/90 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between text-xs text-slate-400">
                  <span className="font-bold text-slate-300 flex items-center gap-1.5">
                    <Flame className="w-4 h-4 text-[#fb923c]" />
                    T 侧进攻总胜率
                  </span>
                  <span className="font-mono-num text-[11px] text-slate-500">
                    {halfWinsCount} 胜 / {halfRoundCount} 回合
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="font-mono-num text-3xl font-black text-[#fb923c]">
                    {halfWinRate.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 rounded-full bg-[#0b0e14] overflow-hidden">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-orange-500 to-amber-400"
                    style={{ width: `${Math.min(100, Math.max(0, halfWinRate))}%` }}
                  />
                </div>
              </div>

              {/* KPI 2: Lurk vs Non-Lurk Win Rate */}
              <div className="xl:col-span-4 rounded-xl bg-[#121722] border border-slate-800/90 p-4 flex flex-col justify-between gap-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-300 flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-sky-400" />
                    走单回合 vs 全员抱团胜率
                  </span>
                  <span className="font-mono-num text-[11px] text-slate-500">
                    走单 {lurkRoundsFiltered.length} 局 · 抱团 {nonLurkRoundsFiltered.length} 局
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-1">
                  <div className="rounded-lg bg-[#0b0e14] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-400">有自由人走单胜率</div>
                    <div className="font-mono-num text-xl font-black text-purple-300 mt-0.5">
                      {displayLurkWinRate.toFixed(1)}%
                    </div>
                  </div>
                  <div className="rounded-lg bg-[#0b0e14] border border-slate-800 p-2.5">
                    <div className="text-[10px] text-slate-400">全员抱团推进胜率</div>
                    <div className="font-mono-num text-xl font-black text-sky-300 mt-0.5">
                      {displayNonLurkWinRate.toFixed(1)}%
                    </div>
                  </div>
                </div>
              </div>

              {/* KPI 3: Team Headline & Primary Lurkers */}
              <div className="md:col-span-2 xl:col-span-5 rounded-xl bg-[#121722] border border-slate-800/90 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                    <Target className="w-4 h-4" />
                    团队 T 侧核心结论
                  </span>
                  {team.primary_lurkers && team.primary_lurkers.length > 0 && (
                    <div className="flex items-center gap-1 flex-wrap text-[11px]">
                      <span className="text-slate-500">主要自由人:</span>
                      {team.primary_lurkers.map((name) => (
                        <span
                          key={name}
                          className="px-2 py-0.5 rounded-full bg-purple-500/15 text-purple-300 border border-purple-500/40 font-bold"
                        >
                          {name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                <p className="text-xs text-slate-100 font-semibold leading-relaxed">
                  {team.headline}
                </p>

                {team.team_suggestions && team.team_suggestions.length > 0 && (
                  <div className="space-y-1 pt-1 border-t border-slate-800/80">
                    {team.team_suggestions.slice(0, 3).map((sg, idx) => (
                      <div key={idx} className="text-[11px] text-slate-400 flex items-start gap-1.5">
                        <Sparkles className="w-3 h-3 text-amber-400 shrink-0 mt-0.5" />
                        <span>{sg}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* SECTION B: Player Role Matrix & Focused Lurker / Tumor Diagnosis */}
          <section ref={playerPanelRef} className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            {/* Left: Player Cards Leaderboard */}
            <div className="xl:col-span-5 rounded-xl bg-[#121722] border border-slate-800/90 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black text-slate-100 flex items-center gap-2">
                  <Award className="w-4 h-4 text-amber-400" />
                  全队 T 侧角色与瘤子榜 ({filteredPlayers.length})
                </h2>
                <span className="text-[11px] text-slate-500">点击选手查看深度鉴定</span>
              </div>

              <div className="space-y-2.5 max-h-[640px] overflow-y-auto pr-1">
                {filteredPlayers.map((p) => {
                  const key = `${p.steamid}-${p.half}`;
                  const selected =
                    activePlayer && `${activePlayer.steamid}-${activePlayer.half}` === key;
                  const vs = getVerdictStyle(p.verdict_level, p.verdict_label);
                  const roleMeta = ROLE_META[p.primary_role] || ROLE_META.flex;

                  return (
                    <button
                      key={key}
                      onClick={() => setSelectedPlayerKey(key)}
                      className={`w-full p-3.5 rounded-xl border text-left transition-all cursor-pointer space-y-2.5 ${
                        selected
                          ? `bg-[#1b2232] ${vs.cardBorder} shadow-[0_0_16px_rgba(245,158,11,0.12)]`
                          : 'bg-[#0b0e14]/85 border-slate-800 hover:border-slate-600'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-black text-slate-50 truncate">
                              {p.name}
                            </span>
                            <span className="px-1.5 py-0.5 rounded text-[10px] font-mono-num bg-slate-800 text-slate-400">
                              {p.half_label}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${roleMeta.bgClass} ${roleMeta.textClass} ${roleMeta.borderClass}`}
                            >
                              {p.primary_role_label || roleMeta.label}
                            </span>
                          </div>
                        </div>

                        <span
                          className={`px-2 py-0.5 rounded-md text-[10px] font-black border shrink-0 ${vs.badgeClass}`}
                        >
                          {vs.label}
                        </span>
                      </div>

                      {/* Role distribution stacked bar */}
                      <RoleStackedBar counts={p.role_counts} total={p.t_rounds} />

                      {/* Tumor Index + Pack Impact + Win Impact */}
                      <div className="pt-2 border-t border-slate-800/80 space-y-1.5">
                        <div className="flex items-center justify-between text-[11px] font-mono-num">
                          <span className="text-slate-400">
                            走单 <strong className="text-purple-300">{p.lurk_rounds}</strong>/{p.t_rounds} 局 ({p.lurk_rate_pct.toFixed(0)}%)
                          </span>
                          <div className="flex items-center gap-2.5">
                            <span className="text-slate-400">
                              正面{' '}
                              <strong className={scoreTextColor(p.pack_impact_score)}>
                                {Math.round(p.pack_impact_score)}
                              </strong>
                            </span>
                            <span className="text-slate-400">
                              胜率{' '}
                              <strong className={scoreTextColor(p.win_impact_score)}>
                                {Math.round(p.win_impact_score)}
                              </strong>
                            </span>
                            <span className="text-slate-400">
                              瘤子{' '}
                              <strong
                                className={
                                  p.tumor_index >= 70
                                    ? 'text-red-400'
                                    : p.tumor_index >= 50
                                      ? 'text-amber-300'
                                      : 'text-emerald-300'
                                }
                              >
                                {Math.round(p.tumor_index)}
                              </strong>
                            </span>
                          </div>
                        </div>

                        <div className="h-1.5 rounded-full bg-[#121722] overflow-hidden border border-slate-800">
                          <div
                            className={`h-full rounded-full transition-all ${tumorBarColor(
                              p.tumor_index,
                            )}`}
                            style={{ width: `${Math.min(100, Math.max(2, p.tumor_index))}%` }}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right: Focused Lurker Deep Diagnosis Panel */}
            <div className="xl:col-span-7 rounded-xl bg-[#121722] border border-slate-800/90 p-5 flex flex-col justify-between gap-4">
              {activePlayer ? (
                (() => {
                  const vs = getVerdictStyle(
                    activePlayer.verdict_level,
                    activePlayer.verdict_label,
                  );
                  const m = activePlayer.metrics;
                  return (
                    <div className="space-y-4">
                      {/* Header */}
                      <div className="flex flex-wrap items-start justify-between gap-3 pb-3.5 border-b border-slate-800">
                        <div>
                          <div className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                            走单玩家深度诊断面板 · {activePlayer.half_label}
                          </div>
                          <div className="flex items-center gap-2.5 flex-wrap mt-1">
                            <h3 className="text-lg font-black text-slate-50">
                              {activePlayer.name}
                            </h3>
                            <span
                              className={`px-2.5 py-0.5 rounded-lg text-xs font-black border ${vs.badgeClass}`}
                            >
                              {vs.label}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-3 font-mono-num">
                          <div className="text-center px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                            <div
                              className={`text-lg font-black leading-none ${scoreTextColor(
                                activePlayer.pack_impact_score,
                              )}`}
                            >
                              {Math.round(activePlayer.pack_impact_score)}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-1">正面作用分</div>
                          </div>
                          <div className="text-center px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                            <div
                              className={`text-lg font-black leading-none ${scoreTextColor(
                                activePlayer.win_impact_score,
                              )}`}
                            >
                              {Math.round(activePlayer.win_impact_score)}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-1">胜率作用分</div>
                          </div>
                          <div className="text-center px-3 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                            <div
                              className={`text-lg font-black leading-none ${
                                activePlayer.tumor_index >= 70
                                  ? 'text-red-400'
                                  : activePlayer.tumor_index >= 50
                                    ? 'text-amber-300'
                                    : 'text-emerald-300'
                              }`}
                            >
                              {Math.round(activePlayer.tumor_index)}
                            </div>
                            <div className="text-[10px] text-slate-500 mt-1">瘤子指数</div>
                          </div>
                        </div>
                      </div>

                      {/* 8 Lurker Evidence KPI Pills */}
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 font-mono-num">
                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">走单率 / 独行占比</div>
                          <div className="text-sm font-black text-purple-300 mt-0.5">
                            {activePlayer.lurk_rate_pct.toFixed(0)}%
                            <span className="text-[11px] text-slate-500 font-normal ml-1">
                              ({activePlayer.solo_time_pct.toFixed(0)}%)
                            </span>
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">与大部队均距</div>
                          <div className="text-sm font-black text-slate-100 mt-0.5">
                            {activePlayer.avg_dist_to_pack_m.toFixed(1)} m
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">走单胜率差</div>
                          <div
                            className={`text-sm font-black mt-0.5 flex items-center gap-1 ${
                              activePlayer.win_rate_delta >= 0
                                ? 'text-emerald-300'
                                : 'text-red-400'
                            }`}
                          >
                            {activePlayer.win_rate_delta >= 0 ? (
                              <TrendingUp className="w-3.5 h-3.5" />
                            ) : (
                              <TrendingDown className="w-3.5 h-3.5" />
                            )}
                            {activePlayer.win_rate_delta >= 0 ? '+' : ''}
                            {activePlayer.win_rate_delta.toFixed(1)}%
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">场均牵制 CT 数</div>
                          <div
                            className={`text-sm font-black mt-0.5 ${
                              m.ct_pinned_avg >= 1.0
                                ? 'text-emerald-300'
                                : m.ct_pinned_avg < 0.5 && activePlayer.lurk_rounds > 0
                                  ? 'text-red-400'
                                  : 'text-amber-300'
                            }`}
                          >
                            {m.ct_pinned_avg.toFixed(2)} 人
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">有效杀 / 垃圾保枪杀</div>
                          <div className="text-sm font-black mt-0.5">
                            <span className="text-emerald-300">{m.impact_kills}</span>
                            <span className="text-slate-600 mx-1">/</span>
                            <span
                              className={
                                m.exit_garbage_kills > 0 ? 'text-red-400' : 'text-slate-400'
                              }
                            >
                              {m.exit_garbage_kills}
                            </span>
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">正面死光仍在远端</div>
                          <div
                            className={`text-sm font-black mt-0.5 ${
                              m.pack_wiped_still_far_count > 0
                                ? 'text-red-400'
                                : 'text-emerald-300'
                            }`}
                          >
                            {m.pack_wiped_still_far_count} 次
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">走单白给阵亡</div>
                          <div
                            className={`text-sm font-black mt-0.5 ${
                              m.solo_early_deaths > 0 ? 'text-amber-300' : 'text-slate-200'
                            }`}
                          >
                            {m.solo_early_deaths} 次
                          </div>
                        </div>

                        <div className="p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800">
                          <div className="text-[10px] text-slate-400 font-sans">正面同步延迟</div>
                          <div className="text-sm font-black text-sky-300 mt-0.5">
                            {m.avg_sync_lag_sec !== null
                              ? `${m.avg_sync_lag_sec.toFixed(1)} s`
                              : '无交火'}
                          </div>
                        </div>
                      </div>

                      {/* 3-Part Narrative Diagnosis */}
                      <div className="space-y-2.5">
                        <div className="rounded-xl bg-[#0b0e14] border border-slate-800 border-l-4 border-l-sky-400 p-3.5">
                          <div className="text-xs font-black text-sky-300 mb-1">
                            一、对正面大部队的作用
                          </div>
                          <p className="text-xs text-slate-200 leading-relaxed">
                            {activePlayer.pack_effect_summary}
                          </p>
                        </div>

                        <div className="rounded-xl bg-[#0b0e14] border border-slate-800 border-l-4 border-l-amber-400 p-3.5">
                          <div className="text-xs font-black text-amber-300 mb-1">
                            二、对单局胜利的作用
                          </div>
                          <p className="text-xs text-slate-200 leading-relaxed">
                            {activePlayer.win_effect_summary}
                          </p>
                        </div>

                        <div
                          className={`rounded-xl bg-[#0b0e14] border border-slate-800 border-l-4 p-3.5 ${
                            activePlayer.verdict_level === 'tumor'
                              ? 'border-l-red-500'
                              : activePlayer.verdict_level === 'disconnected'
                                ? 'border-l-amber-500'
                                : 'border-l-emerald-400'
                          }`}
                        >
                          <div
                            className={`text-xs font-black mb-1 ${
                              activePlayer.verdict_level === 'tumor'
                                ? 'text-red-300'
                                : activePlayer.verdict_level === 'disconnected'
                                  ? 'text-amber-300'
                                  : 'text-emerald-300'
                            }`}
                          >
                            三、是否脱离变成「瘤子」鉴定结论
                          </div>
                          <p className="text-xs text-slate-200 leading-relaxed">
                            {activePlayer.tumor_diagnosis}
                          </p>
                        </div>
                      </div>

                      {/* Suggestions & Round Jump Buttons */}
                      <div className="pt-2 border-t border-slate-800/80 space-y-3">
                        {activePlayer.suggestions && activePlayer.suggestions.length > 0 && (
                          <div className="space-y-1.5">
                            <div className="text-xs font-bold text-slate-300">针对性改进建议</div>
                            {activePlayer.suggestions.map((sg, i) => (
                              <div
                                key={i}
                                className="flex items-start gap-1.5 text-xs text-slate-300"
                              >
                                <Sparkles className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
                                <span>{sg}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center gap-4">
                          {activePlayer.highlight_lurk_rounds?.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold text-emerald-300">
                                高光走单回合:
                              </span>
                              {activePlayer.highlight_lurk_rounds.map((rNum) => (
                                <button
                                  key={`hl-${rNum}`}
                                  onClick={() => jumpToRound(rNum)}
                                  className="px-2 py-0.5 rounded bg-emerald-500/15 hover:bg-emerald-500 hover:text-[#0b0e14] text-emerald-300 border border-emerald-500/40 text-[11px] font-mono-num font-bold transition-colors cursor-pointer"
                                >
                                  R{rNum}
                                </button>
                              ))}
                            </div>
                          )}

                          {activePlayer.problem_lurk_rounds?.length > 0 && (
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[11px] font-bold text-red-300">
                                问题脱节回合:
                              </span>
                              {activePlayer.problem_lurk_rounds.map((rNum) => (
                                <button
                                  key={`pb-${rNum}`}
                                  onClick={() => jumpToRound(rNum)}
                                  className="px-2 py-0.5 rounded bg-red-500/15 hover:bg-red-500 hover:text-white text-red-300 border border-red-500/45 text-[11px] font-mono-num font-bold transition-colors cursor-pointer"
                                >
                                  R{rNum}
                                </button>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="py-16 text-center text-xs text-slate-500">
                  请从左侧选择一名 T 侧选手查看深度诊断
                </div>
              )}
            </div>
          </section>

          {/* SECTION C: Per-Round T-Side Role & Pack-vs-Lurker 2D Map */}
          <section
            ref={roundSectionRef}
            className="rounded-xl bg-[#121722] border border-slate-800/90 p-4 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-black text-slate-100 flex items-center gap-2">
                <Crosshair className="w-4 h-4 text-amber-400" />
                逐回合 T 侧角色站位 & 大部队 vs 自由人 2D 轨迹对比 ({filteredRounds.length} 回合)
              </h2>
              <div className="flex items-center gap-3 text-[11px] text-slate-400">
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-purple-400" /> 有自由人走单
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-red-500" /> 瘤子脱节警报 (≥60)
                </span>
              </div>
            </div>

            {/* Horizontal T-Round Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-2">
              {filteredRounds.map((r) => {
                const selected = activeRound?.round_num === r.round_num;
                const hasTumorAlert = r.player_roles.some(
                  (p) => p.is_lurker && (p.lurk_detail?.tumor_index ?? 0) >= 60,
                );
                return (
                  <button
                    key={r.round_num}
                    onClick={() => setSelectedRoundNum(r.round_num)}
                    className={`relative shrink-0 min-w-[74px] px-2.5 py-2 rounded-lg border text-left transition-all cursor-pointer ${
                      selected
                        ? 'bg-amber-500/18 border-amber-400 shadow-[0_0_12px_rgba(245,158,11,0.22)]'
                        : 'bg-[#0b0e14] border-slate-800 hover:border-slate-600'
                    }`}
                  >
                    {hasTumorAlert && (
                      <span
                        title="本回合存在高瘤子指数脱节走单"
                        className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-red-500 shadow-[0_0_6px_rgba(239,68,68,0.9)]"
                      />
                    )}
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono-num text-xs font-black text-slate-100">
                        R{r.round_num}
                      </span>
                      <span className="text-[9px] font-mono-num text-slate-500">
                        H{r.half}
                      </span>
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[10px] font-mono-num">
                      <span
                        className={
                          r.t_won ? 'text-emerald-400 font-bold' : 'text-red-400 font-semibold'
                        }
                      >
                        {r.t_won ? 'T胜' : 'T负'}
                      </span>
                      {r.has_lurker ? (
                        <span className="px-1 rounded bg-purple-500/20 text-purple-300 text-[9px] font-sans font-bold">
                          走单
                        </span>
                      ) : (
                        <span className="text-slate-600 text-[9px] font-sans">抱团</span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Active Round Split View */}
            {activeRound && (
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 pt-1">
                {/* Left: 2D Pack vs Lurker Canvas + Actions */}
                <div className="xl:col-span-5 flex flex-col gap-3">
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono-num text-sm font-black text-amber-300">
                        第 {activeRound.round_num} 回合
                      </span>
                      <span className="px-2 py-0.5 rounded text-[11px] bg-slate-800 text-slate-300 font-mono-num">
                        {activeRound.half_label}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                          activeRound.t_won
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                            : 'bg-red-500/15 text-red-300 border-red-500/40'
                        }`}
                      >
                        {activeRound.t_won ? '进攻成功' : '进攻失利'}
                      </span>
                    </div>

                    <div className="text-[11px] text-slate-300 font-semibold">
                      大部队: <span className="text-sky-300">{activeRound.pack_zone || '主攻'}</span> (
                      {activeRound.pack_size}人)
                    </div>
                  </div>

                  <TSideRoundMapCanvas
                    mapName={data.map_name}
                    round={activeRound}
                    highlightSteamId={activePlayer?.steamid}
                  />

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      onClick={() =>
                        onOpenRadar({
                          demoId: data.demo_id,
                          demoFilename: data.demo_filename,
                          demoPath: data.demo_path,
                          mapName: data.map_name,
                          startTick: activeRound.freeze_end_tick || activeRound.start_tick,
                          endTick: activeRound.end_tick,
                          tickrate: data.tickrate,
                          focusPlayer:
                            activeRound.lurker_names?.[0] || activePlayer?.name,
                          roundNum: activeRound.round_num,
                          title: `T 侧 R${activeRound.round_num} (${activeRound.round_verdict})`,
                        })
                      }
                      className="py-2 px-3 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Radar className="w-3.5 h-3.5" />
                      <span>2D 雷达回放本回合</span>
                    </button>

                    <button
                      onClick={() => handleCopyRoundCmd(activeRound)}
                      className="py-2 px-3 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>复制跳转命令</span>
                    </button>

                    <button
                      onClick={() => handleLaunchRoundCs2(activeRound)}
                      className="py-2 px-3 rounded-lg bg-[#1b2232] hover:bg-sky-500/20 hover:text-sky-300 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>启动 CS2 复盘</span>
                    </button>
                  </div>
                </div>

                {/* Right: 5-Player Role Table + Round Lurker Diagnosis */}
                <div className="xl:col-span-7 space-y-3">
                  {/* Round Verdict Summary */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 flex flex-wrap items-center justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="text-xs font-black text-amber-300">
                        本回合战术评估：{activeRound.round_verdict}
                      </div>
                      <p className="text-xs text-slate-300 leading-relaxed">
                        {activeRound.round_summary}
                      </p>
                    </div>
                  </div>

                  {/* 5-Player T-Side Role Table */}
                  <div className="rounded-xl bg-[#0b0e14] border border-slate-800 overflow-hidden">
                    <div className="px-3.5 py-2 bg-[#1b2232]/70 border-b border-slate-800 flex items-center justify-between">
                      <span className="text-xs font-black text-slate-100">
                        本回合 5 人进攻角色分配与大部队间距
                      </span>
                      <span className="text-[11px] font-mono-num text-slate-400">
                        {activeRound.player_roles.length} 名 T 侧选手
                      </span>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="text-[11px] text-slate-500 border-b border-slate-800 bg-[#121722]/60">
                            <th className="py-2 px-3">选手</th>
                            <th className="py-2 px-2">判定角色</th>
                            <th className="py-2 px-2">活动区域</th>
                            <th className="py-2 px-2 text-center">K / D / DMG</th>
                            <th className="py-2 px-2 text-right">均距 / 最远</th>
                            <th className="py-2 px-3 text-right">独行占比</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/60">
                          {activeRound.player_roles.map((pr) => {
                            const rm = ROLE_META[pr.role] || ROLE_META.flex;
                            return (
                              <tr
                                key={pr.steamid || pr.name}
                                className={
                                  pr.is_lurker
                                    ? 'bg-purple-500/8 hover:bg-purple-500/14'
                                    : 'hover:bg-[#1b2232]/50'
                                }
                              >
                                <td className="py-2.5 px-3 font-semibold text-slate-100 whitespace-nowrap">
                                  <div className="flex items-center gap-1.5">
                                    <span>{pr.name}</span>
                                    {!pr.survived && (
                                      <Skull
                                        className="w-3 h-3 text-slate-500"
                                        aria-label="阵亡"
                                      />
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 whitespace-nowrap">
                                  <span
                                    className={`px-2 py-0.5 rounded text-[10px] font-bold border ${rm.bgClass} ${rm.textClass} ${rm.borderClass}`}
                                  >
                                    {pr.role_label || rm.label}
                                  </span>
                                </td>
                                <td className="py-2.5 px-2 text-slate-300 truncate max-w-[120px]">
                                  {pr.zone || '-'}
                                </td>
                                <td className="py-2.5 px-2 text-center font-mono-num whitespace-nowrap">
                                  <span className="text-slate-100 font-bold">{pr.kills}</span>
                                  <span className="text-slate-600">/</span>
                                  <span className="text-slate-400">{pr.deaths}</span>
                                  <span className="text-slate-600 mx-1">·</span>
                                  <span className="text-amber-300">{pr.damage}</span>
                                </td>
                                <td className="py-2.5 px-2 text-right font-mono-num whitespace-nowrap">
                                  <span
                                    className={
                                      pr.avg_dist_to_pack_m >= 22
                                        ? 'text-purple-300 font-bold'
                                        : 'text-slate-200'
                                    }
                                  >
                                    {pr.avg_dist_to_pack_m.toFixed(1)}m
                                  </span>
                                  <span className="text-slate-600"> / </span>
                                  <span className="text-slate-400">
                                    {pr.max_dist_to_pack_m.toFixed(0)}m
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-right font-mono-num whitespace-nowrap">
                                  <span
                                    className={
                                      pr.solo_time_pct >= 40
                                        ? 'text-amber-300 font-bold'
                                        : 'text-slate-400'
                                    }
                                  >
                                    {pr.solo_time_pct.toFixed(0)}%
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Per-Round Lurker Impact & Tumor Diagnosis Cards */}
                  {roundLurkers.length > 0 ? (
                    <div className="space-y-2.5">
                      {roundLurkers.map((lk) => {
                        const d = lk.lurk_detail;
                        if (!d) return null;
                        const isBad = d.tumor_index >= 65;
                        const isGood = d.tumor_index < 35;
                        return (
                          <div
                            key={`lurk-${lk.steamid}`}
                            className={`rounded-xl bg-[#0b0e14] border p-4 space-y-2.5 ${
                              isBad
                                ? 'border-red-500/50'
                                : isGood
                                  ? 'border-emerald-500/45'
                                  : 'border-amber-500/40'
                            }`}
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-xs font-black text-slate-50">
                                  自由人单回合鉴定：{lk.name}
                                </span>
                                <span
                                  className={`px-2 py-0.5 rounded text-[10px] font-black border ${
                                    isBad
                                      ? 'bg-red-500/20 text-red-300 border-red-500/50'
                                      : isGood
                                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/45'
                                        : 'bg-amber-500/20 text-amber-300 border-amber-500/45'
                                  }`}
                                >
                                  {d.round_tag}
                                </span>
                              </div>

                              <div className="flex items-center gap-2.5 font-mono-num text-[11px]">
                                <span className="text-slate-400">
                                  正面分{' '}
                                  <strong className={scoreTextColor(d.pack_impact_score)}>
                                    {Math.round(d.pack_impact_score)}
                                  </strong>
                                </span>
                                <span className="text-slate-400">
                                  瘤子指数{' '}
                                  <strong
                                    className={
                                      isBad
                                        ? 'text-red-400'
                                        : isGood
                                          ? 'text-emerald-300'
                                          : 'text-amber-300'
                                    }
                                  >
                                    {Math.round(d.tumor_index)}
                                  </strong>
                                </span>
                              </div>
                            </div>

                            {/* Evidence Chips */}
                            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-num">
                              <span className="px-2 py-0.5 rounded bg-[#121722] border border-slate-800 text-slate-200">
                                牵制 CT <strong className="text-sky-300">{d.ct_pinned_count}</strong> 人
                              </span>
                              <span className="px-2 py-0.5 rounded bg-[#121722] border border-slate-800 text-slate-200">
                                有效/断回防杀{' '}
                                <strong className="text-emerald-300">
                                  {d.impact_kills} ({d.flank_kills} 侧翼)
                                </strong>
                              </span>
                              {d.exit_garbage_kills > 0 && (
                                <span className="px-2 py-0.5 rounded bg-red-500/15 border border-red-500/40 text-red-300 font-bold">
                                  保枪垃圾杀 {d.exit_garbage_kills}
                                </span>
                              )}
                              <span className="px-2 py-0.5 rounded bg-[#121722] border border-slate-800 text-slate-200">
                                同步延迟{' '}
                                <strong className="text-amber-300">
                                  {d.sync_lag_sec !== null ? `${d.sync_lag_sec.toFixed(1)}s` : '未参战'}
                                </strong>
                              </span>
                              {d.pack_wiped_while_far && (
                                <span className="px-2 py-0.5 rounded bg-red-500/20 border border-red-500/50 text-red-200 font-sans font-bold">
                                  正面死光仍在远端逛街
                                </span>
                              )}
                              {d.solo_early_death && (
                                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-500/45 text-amber-200 font-sans font-bold">
                                  走单过早白给
                                </span>
                              )}
                            </div>

                            <div className="space-y-1 text-xs">
                              <div className="text-sky-200/95">
                                <span className="text-slate-400 font-semibold">正面影响：</span>
                                {d.pack_effect}
                              </div>
                              <div className="text-slate-200">
                                <span className="text-slate-400 font-semibold">单回合诊断：</span>
                                {d.diagnosis}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5 text-xs text-slate-400 flex items-center gap-2">
                      <Users className="w-4 h-4 text-sky-400 shrink-0" />
                      <span>本回合全队抱团协作推进，未出现脱离大部队的自由人走单行为。</span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
