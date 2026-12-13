import React, { useEffect, useState } from 'react';
import {
  X,
  Users,
  Clock,
  Flame,
  Sparkles,
  Loader2,
  FolderOpen,
  Radar,
  Plus,
  Check,
  Copy,
  Play,
  Trophy,
  AlertTriangle,
  ClipboardCheck,
  Compass,
} from 'lucide-react';
import { api } from '../api';
import type { DemoDetailResponse, HighlightClip, PlayerStats, RadarTarget, ReviewTarget } from '../types';
import {
  buildCs2JumpCommand,
  copyToClipboard,
  formatBytes,
  formatCategoryLabel,
  formatDate,
  formatDuration,
  formatEngineLabel,
  formatShortSec,
  formatTagLabel,
  getMapMeta,
  getScoreTier,
  normalizeTeam,
} from '../utils/format';
import { KillfeedRow } from './KillfeedBadge';

interface DemoDetailDrawerProps {
  demoId: number | null;
  onClose: () => void;
  queuedHighlightIds: Set<number>;
  onParseComplete: () => void;
  onOpenRadar: (target: RadarTarget) => void;
  onOpenReview: (target: ReviewTarget) => void;
  onOpenTSide: (demoId: number) => void;
  onAddClip: (highlight: HighlightClip) => Promise<void>;
  onFilterPlayerHighlights: (playerName: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

type DrawerTab = 'scoreboard' | 'rounds' | 'highlights';

export const DemoDetailDrawer: React.FC<DemoDetailDrawerProps> = ({
  demoId,
  onClose,
  queuedHighlightIds,
  onParseComplete,
  onOpenRadar,
  onOpenReview,
  onOpenTSide,
  onAddClip,
  onFilterPlayerHighlights,
  onToast,
}) => {
  const [detail, setDetail] = useState<DemoDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [tab, setTab] = useState<DrawerTab>('scoreboard');

  const loadDetail = async (id: number) => {
    setLoading(true);
    try {
      const data = await api.getDemoDetail(id);
      setDetail(data);
    } catch (err) {
      onToast(
        'error',
        '加载 Demo 详情失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (demoId !== null) {
      setTab('scoreboard');
      loadDetail(demoId);
    } else {
      setDetail(null);
    }
  }, [demoId]);

  if (demoId === null) return null;

  const handleParse = async () => {
    setParsing(true);
    try {
      const res = await api.parseDemo(demoId, Boolean(detail?.demo?.parsed));
      setDetail(res);
      onParseComplete();
      onToast(
        'success',
        'Demo 高光解析完成',
        `发现 ${res.highlights?.length ?? 0} 个精彩片段，共 ${res.rounds?.length ?? 0} 个回合`,
      );
    } catch (err) {
      onToast(
        'error',
        '解析失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setParsing(false);
    }
  };

  const handleOpenFolder = async () => {
    if (!detail?.demo.path) return;
    try {
      await api.openFolder(detail.demo.path);
    } catch (err) {
      onToast('error', '打开目录失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyCommand = async (h: HighlightClip) => {
    const cmd = buildCs2JumpCommand(h.demo_path || detail?.demo.path || '', h.start_tick, h.player_name);
    const ok = await copyToClipboard(cmd);
    if (ok) {
      onToast('success', '已复制 CS2 控制台跳转命令', cmd);
    } else {
      onToast('error', '复制失败');
    }
  };

  const handleLaunchCs2 = async (h: HighlightClip) => {
    try {
      const res = await api.launchCs2({
        demo_path: h.demo_path || detail?.demo.path || '',
        start_tick: h.start_tick,
        player_name: h.player_name,
      });
      if (res.ok) {
        onToast('success', '正在启动 CS2 播放片段', res.message || res.command);
      } else {
        onToast('warning', '无法直接启动 CS2', res.message || '已生成控制台命令');
      }
    } catch (err) {
      onToast('error', '启动 CS2 失败', err instanceof Error ? err.message : String(err));
    }
  };

  const demo = detail?.demo;
  const mapMeta = getMapMeta(demo?.map_name);
  const players = detail?.players || [];
  const ctPlayers = players
    .filter((p) => normalizeTeam(p.team) === 'CT')
    .sort((a, b) => b.kills - a.kills);
  const tPlayers = players
    .filter((p) => normalizeTeam(p.team) === 'T')
    .sort((a, b) => b.kills - a.kills);
  const otherPlayers = players.filter((p) => normalizeTeam(p.team) === 'SPEC');

  const renderTeamTable = (title: string, teamCode: 'CT' | 'T' | 'SPEC', list: PlayerStats[]) => {
    if (list.length === 0) return null;
    const headerAccent =
      teamCode === 'CT'
        ? 'border-l-[#38bdf8] text-[#38bdf8]'
        : teamCode === 'T'
          ? 'border-l-[#fb923c] text-[#fb923c]'
          : 'border-l-slate-400 text-slate-300';

    return (
      <div className="rounded-xl bg-[#0b0e14] border border-slate-800 overflow-hidden">
        <div className={`px-3.5 py-2 bg-[#1b2232]/70 border-b border-slate-800 border-l-4 flex items-center justify-between ${headerAccent}`}>
          <span className="text-xs font-black tracking-wide">{title}</span>
          <span className="text-[11px] font-mono-num text-slate-400">{list.length} 名选手</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-[11px] text-slate-500 border-b border-slate-800/80 bg-[#121722]/60">
                <th className="text-left py-2 px-3 font-medium">选手 (点击看高光)</th>
                <th className="text-center py-2 px-2 font-medium">K / D / A</th>
                <th className="text-right py-2 px-2 font-medium">HS%</th>
                <th className="text-right py-2 px-2 font-medium">ADR</th>
                <th className="text-center py-2 px-2 font-medium">3K / 4K / 5K</th>
                <th className="text-center py-2 px-2 font-medium">残局</th>
                <th className="text-right py-2 px-2.5 font-medium">复盘</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60">
              {list.map((p) => {
                const kd = p.deaths > 0 ? p.kills / p.deaths : p.kills;
                return (
                  <tr key={p.steamid || p.name} className="hover:bg-[#1b2232]/50 transition-colors">
                    <td className="py-2.5 px-3">
                      <button
                        onClick={() => onFilterPlayerHighlights(p.name)}
                        className="font-semibold text-slate-100 hover:text-amber-400 transition-colors text-left cursor-pointer truncate max-w-[160px] block"
                        title={`筛选 ${p.name} 的全部高光`}
                      >
                        {p.name}
                      </button>
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono-num">
                      <span className="text-slate-100 font-bold">{p.kills}</span>
                      <span className="text-slate-600"> / </span>
                      <span className="text-slate-400">{p.deaths}</span>
                      <span className="text-slate-600"> / </span>
                      <span className="text-slate-400">{p.assists}</span>
                      <span
                        className={`ml-1.5 text-[10px] ${
                          kd >= 1.2 ? 'text-emerald-400' : kd < 0.8 ? 'text-red-400' : 'text-slate-500'
                        }`}
                      >
                        ({kd.toFixed(2)})
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-amber-300">
                      {Math.round(p.hs_pct || 0)}%
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono-num text-slate-200">
                      {(p.adr || 0).toFixed(1)}
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono-num">
                      <span className={p.multi_3k > 0 ? 'text-sky-300 font-bold' : 'text-slate-600'}>
                        {p.multi_3k}
                      </span>
                      <span className="text-slate-700"> / </span>
                      <span className={p.multi_4k > 0 ? 'text-amber-300 font-bold' : 'text-slate-600'}>
                        {p.multi_4k}
                      </span>
                      <span className="text-slate-700"> / </span>
                      <span className={p.multi_5k > 0 ? 'text-red-400 font-black' : 'text-slate-600'}>
                        {p.multi_5k}
                      </span>
                    </td>
                    <td className="py-2.5 px-2 text-center font-mono-num">
                      {p.clutches > 0 ? (
                        <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-bold">
                          {p.clutches}
                        </span>
                      ) : (
                        <span className="text-slate-600">0</span>
                      )}
                    </td>
                    <td className="py-2.5 px-2.5 text-right">
                      {demo && (
                        <button
                          onClick={() =>
                            onOpenReview({
                              demoId: demo.id,
                              steamid: p.steamid || undefined,
                            })
                          }
                          title={`进入 ${p.name} 的本场逐回合复盘`}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-amber-500/15 hover:bg-amber-500 hover:text-[#0b0e14] text-amber-300 border border-amber-500/40 text-[10px] font-bold transition-colors cursor-pointer"
                        >
                          <ClipboardCheck className="w-3 h-3" />
                          <span>复盘</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-black/65 backdrop-blur-[2px]">
      {/* Backdrop click closes */}
      <div className="flex-1" onClick={onClose} />

      <div className="w-full max-w-[780px] h-full bg-[#121722] border-l border-slate-800 shadow-2xl flex flex-col">
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-800 flex items-start justify-between gap-4 bg-[#0b0e14]/70">
          <div className="min-w-0 flex-1">
            {demo ? (
              <>
                <div className="flex items-center gap-2 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded text-xs font-bold border ${mapMeta.bgClass} ${mapMeta.borderClass} ${mapMeta.textClass}`}
                  >
                    {demo.map_name || '未知地图'} · {mapMeta.cnName}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[11px] font-mono-num bg-slate-800 text-slate-300 border border-slate-700">
                    {formatEngineLabel(demo.engine)}
                  </span>
                  {['.zip', '.gz', '.bz2'].includes((demo.ext || '').toLowerCase()) && (
                    <span className="px-2 py-0.5 rounded text-[11px] font-mono-num font-bold bg-amber-500/15 text-amber-300 border border-amber-500/40">
                      ZIP 压缩包
                    </span>
                  )}
                  {((demo.server_name || '').includes('完美') ||
                    (demo.path || '').toLowerCase().includes('wmpvp')) && (
                    <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-red-500/15 text-red-300 border border-red-500/40">
                      完美平台
                    </span>
                  )}
                  {demo.parsed && (
                    <span className="font-mono-num text-sm font-black px-2.5 py-0.5 rounded bg-[#1b2232] border border-slate-700">
                      <span className="text-[#38bdf8]">CT {demo.score_ct}</span>
                      <span className="text-slate-500 mx-1.5">:</span>
                      <span className="text-[#fb923c]">{demo.score_t} T</span>
                    </span>
                  )}
                </div>
                <h3
                  className="text-sm font-bold text-slate-100 truncate mt-2 font-mono-num"
                  title={demo.filename}
                >
                  {demo.filename}
                </h3>
                <div className="flex items-center flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-400 mt-1 font-mono-num">
                  <span>大小: {formatBytes(demo.size_bytes)}</span>
                  <span>时长: {formatDuration(demo.duration_sec)}</span>
                  <span>Tickrate: {demo.tickrate || 64}</span>
                  <span>修改: {formatDate(demo.mtime)}</span>
                </div>
              </>
            ) : (
              <div className="h-14 flex items-center gap-2 text-slate-400 text-sm">
                <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
                正在加载 Demo 详情...
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {demo && (
              <>
                <button
                  onClick={() => onOpenTSide(demo.id)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-purple-500/15 hover:bg-purple-500/25 text-purple-300 border border-purple-500/40 text-xs font-bold cursor-pointer"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>T 侧分析</span>
                </button>
                <button
                  onClick={() => onOpenReview({ demoId: demo.id })}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 text-sky-300 border border-sky-500/40 text-xs font-bold cursor-pointer"
                >
                  <ClipboardCheck className="w-3.5 h-3.5" />
                  <span>进入复盘</span>
                </button>
                <button
                  onClick={handleParse}
                  disabled={parsing}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {parsing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>{demo.parsed ? '重新解析' : '立即解析高光'}</span>
                </button>
                <button
                  onClick={handleOpenFolder}
                  title="在资源管理器中打开所在目录"
                  className="p-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                >
                  <FolderOpen className="w-4 h-4" />
                </button>
              </>
            )}
            <button
              onClick={onClose}
              className="p-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Sub Tabs */}
        <div className="px-5 pt-3 border-b border-slate-800 flex items-center gap-1 bg-[#121722]">
          <button
            onClick={() => setTab('scoreboard')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              tab === 'scoreboard'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>战绩面板 ({players.length})</span>
          </button>
          <button
            onClick={() => setTab('rounds')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              tab === 'rounds'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>回合时间轴 ({detail?.rounds?.length ?? 0})</span>
          </button>
          <button
            onClick={() => setTab('highlights')}
            className={`px-3.5 py-2 text-xs font-bold border-b-2 transition-colors flex items-center gap-1.5 cursor-pointer ${
              tab === 'highlights'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            <span>本场高光 ({detail?.highlights?.length ?? 0})</span>
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="py-20 flex flex-col items-center justify-center text-slate-400 gap-3">
              <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
              <span className="text-xs">正在读取对局数据...</span>
            </div>
          ) : !detail || !demo?.parsed ? (
            <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-8 text-center space-y-3">
              {demo?.parse_error ? (
                <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />
              ) : (
                <Sparkles className="w-10 h-10 text-amber-400 mx-auto" />
              )}
              <div className="text-sm font-bold text-slate-100">
                {demo?.parse_error ? '上次解析出现异常' : '此 Demo 尚未解析高光与战绩'}
              </div>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {demo?.parse_error ||
                  '点击下方按钮即可深度解析本局所有击杀事件、多杀/残局高光、选手 ADR 与 2D 坐标轨迹。'}
              </p>
              <button
                onClick={handleParse}
                disabled={parsing}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer"
              >
                {parsing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                <span>{parsing ? '正在解析，请稍候...' : '立即解析战绩与高光'}</span>
              </button>
            </div>
          ) : tab === 'scoreboard' ? (
            <div className="space-y-4">
              {renderTeamTable('反恐精英 (CT)', 'CT', ctPlayers)}
              {renderTeamTable('恐怖分子 (T)', 'T', tPlayers)}
              {renderTeamTable('其他 / 观察者', 'SPEC', otherPlayers)}
              {players.length === 0 && (
                <div className="text-center py-12 text-xs text-slate-500">
                  此 Demo 未包含选手战绩记录
                </div>
              )}
            </div>
          ) : tab === 'rounds' ? (
            <div className="space-y-4">
              {/* Visual strip */}
              <div className="rounded-xl bg-[#0b0e14] border border-slate-800 p-3.5">
                <div className="text-[11px] text-slate-400 mb-2 flex items-center justify-between">
                  <span>胜负走势条 (蓝=CT 橙=T)</span>
                  <span className="font-mono-num">共 {detail.rounds.length} 回合</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {detail.rounds.map((r) => {
                    const win = normalizeTeam(r.winner);
                    return (
                      <button
                        key={r.round_num}
                        onClick={() =>
                          onOpenRadar({
                            demoId: demo.id,
                            demoFilename: demo.filename,
                            demoPath: demo.path,
                            mapName: demo.map_name,
                            startTick: r.freeze_end_tick || r.start_tick,
                            endTick: r.end_tick,
                            tickrate: demo.tickrate,
                            roundNum: r.round_num,
                            title: `第 ${r.round_num} 回合 (${r.ct_score}:${r.t_score})`,
                          })
                        }
                        title={`R${r.round_num} · ${win} 胜 (${r.reason || '-'}) · ${r.kills_count} 击杀 · 点击 2D 回放`}
                        className={`w-7 h-7 rounded font-mono-num text-[11px] font-bold border transition-transform hover:scale-110 cursor-pointer ${
                          win === 'CT'
                            ? 'bg-sky-500/20 border-sky-500/50 text-sky-300'
                            : win === 'T'
                              ? 'bg-orange-500/20 border-orange-500/50 text-orange-300'
                              : 'bg-slate-800 border-slate-700 text-slate-400'
                        }`}
                      >
                        {r.round_num}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Round list */}
              <div className="space-y-2">
                {detail.rounds.map((r) => {
                  const win = normalizeTeam(r.winner);
                  return (
                    <div
                      key={r.round_num}
                      className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg bg-[#0b0e14] border border-slate-800 hover:border-slate-700"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-10 font-mono-num text-xs font-black text-slate-300">
                          R{String(r.round_num).padStart(2, '0')}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-bold border ${
                            win === 'CT'
                              ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                              : win === 'T'
                                ? 'bg-orange-500/15 border-orange-500/40 text-orange-300'
                                : 'bg-slate-800 border-slate-700 text-slate-400'
                          }`}
                        >
                          <Trophy className="w-3 h-3 inline mr-1" />
                          {win === 'CT' ? 'CT 胜' : win === 'T' ? 'T 胜' : '平局'}
                        </span>
                        <span className="font-mono-num text-xs text-slate-300">
                          {r.ct_score} : {r.t_score}
                        </span>
                        <span className="text-[11px] text-slate-500 truncate">
                          {r.reason || ''} · {r.kills_count} 击杀
                        </span>
                      </div>

                      <button
                        onClick={() =>
                          onOpenRadar({
                            demoId: demo.id,
                            demoFilename: demo.filename,
                            demoPath: demo.path,
                            mapName: demo.map_name,
                            startTick: r.freeze_end_tick || r.start_tick,
                            endTick: r.end_tick,
                            tickrate: demo.tickrate,
                            roundNum: r.round_num,
                            title: `第 ${r.round_num} 回合完整回放`,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#1b2232] hover:bg-amber-500/20 hover:text-amber-300 border border-slate-700 text-[11px] font-semibold text-slate-300 cursor-pointer shrink-0"
                      >
                        <Radar className="w-3.5 h-3.5" />
                        <span>2D 回放</span>
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {detail.highlights.length === 0 ? (
                <div className="text-center py-12 text-xs text-slate-500">
                  本场对局未检测到符合条件的高光片段
                </div>
              ) : (
                detail.highlights.map((h) => {
                  const tier = getScoreTier(h.score);
                  const isQueued = queuedHighlightIds.has(h.id);
                  return (
                    <div
                      key={h.id}
                      className="rounded-xl bg-[#0b0e14] border border-slate-800 hover:border-amber-500/40 p-4 space-y-3 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-black border ${tier.badgeClass}`}
                            >
                              热度 {Math.round(h.score)}
                            </span>
                            <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                              {formatCategoryLabel(h.category)}
                            </span>
                            <span className="text-xs font-bold text-slate-100">
                              {h.player_name}
                            </span>
                            <span className="text-[11px] font-mono-num text-slate-500">
                              R{h.round_num} · {formatShortSec(h.duration_sec)}
                            </span>
                          </div>
                          <div className="text-xs text-slate-300 mt-1.5 font-medium">
                            {h.title}
                          </div>
                          {h.tags && h.tags.length > 0 && (
                            <div className="flex flex-wrap gap-1.5 mt-2">
                              {h.tags.map((t) => (
                                <span
                                  key={t}
                                  className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-[#1b2232] text-slate-300 border border-slate-700"
                                >
                                  {formatTagLabel(t)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>

                      {h.kills && h.kills.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {h.kills.map((k, idx) => (
                            <KillfeedRow
                              key={`${h.id}-${idx}`}
                              kill={k}
                              highlightPlayer={h.player_name}
                              compact
                            />
                          ))}
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/80">
                        <button
                          onClick={() =>
                            onOpenRadar({
                              demoId: h.demo_id || demo.id,
                              demoFilename: h.demo_filename || demo.filename,
                              demoPath: h.demo_path || demo.path,
                              mapName: h.map_name || demo.map_name,
                              startTick: h.start_tick,
                              endTick: h.end_tick,
                              tickrate: demo.tickrate,
                              focusPlayer: h.player_name,
                              roundNum: h.round_num,
                              title: h.title,
                              highlight: h,
                            })
                          }
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/40 text-xs font-bold cursor-pointer"
                        >
                          <Radar className="w-3.5 h-3.5" />
                          <span>2D 预览</span>
                        </button>

                        <button
                          onClick={() => onAddClip(h)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold border cursor-pointer ${
                            isQueued
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                              : 'bg-[#1b2232] hover:bg-slate-700 text-slate-200 border-slate-700'
                          }`}
                        >
                          {isQueued ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                          <span>{isQueued ? '已在清单' : '加入清单'}</span>
                        </button>

                        <button
                          onClick={() => handleCopyCommand(h)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 text-xs cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>复制命令</span>
                        </button>

                        <button
                          onClick={() => handleLaunchCs2(h)}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1b2232] hover:bg-sky-500/20 hover:text-sky-300 text-slate-300 border border-slate-700 text-xs cursor-pointer"
                        >
                          <Play className="w-3.5 h-3.5" />
                          <span>启动 CS2</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
