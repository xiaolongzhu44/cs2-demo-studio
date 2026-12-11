import React, { useMemo, useState } from 'react';
import {
  Clapperboard,
  ArrowUp,
  ArrowDown,
  Trash2,
  Radar,
  Copy,
  Download,
  Save,
  Flame,
  Clock,
  Check,
  Loader2,
  StickyNote,
} from 'lucide-react';
import { api } from '../api';
import type { QueuedClip, RadarTarget } from '../types';
import {
  buildCs2JumpCommand,
  copyToClipboard,
  formatCategoryLabel,
  formatDuration,
  formatShortSec,
  getMapMeta,
  getScoreTier,
} from '../utils/format';

interface ClipQueueViewProps {
  clips: QueuedClip[];
  loading: boolean;
  onRefreshClips: () => Promise<void>;
  onOpenRadar: (target: RadarTarget) => void;
  onOpenExport: () => void;
  onGoToHighlights: () => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

interface ClipEditDraft {
  pre_roll_sec: number;
  post_roll_sec: number;
  note: string;
}

export const ClipQueueView: React.FC<ClipQueueViewProps> = ({
  clips,
  loading,
  onRefreshClips,
  onOpenRadar,
  onOpenExport,
  onGoToHighlights,
  onToast,
}) => {
  const [drafts, setDrafts] = useState<Record<number, ClipEditDraft>>({});
  const [savingId, setSavingId] = useState<number | null>(null);
  const [reordering, setReordering] = useState(false);

  const getDraft = (clip: QueuedClip): ClipEditDraft => {
    return (
      drafts[clip.clip_id] ?? {
        pre_roll_sec: clip.pre_roll_sec ?? 3,
        post_roll_sec: clip.post_roll_sec ?? 2,
        note: clip.note ?? '',
      }
    );
  };

  const updateDraft = (clip: QueuedClip, patch: Partial<ClipEditDraft>) => {
    const cur = getDraft(clip);
    setDrafts((prev) => ({
      ...prev,
      [clip.clip_id]: { ...cur, ...patch },
    }));
  };

  const isDirty = (clip: QueuedClip): boolean => {
    const d = drafts[clip.clip_id];
    if (!d) return false;
    return (
      d.pre_roll_sec !== (clip.pre_roll_sec ?? 3) ||
      d.post_roll_sec !== (clip.post_roll_sec ?? 2) ||
      d.note !== (clip.note ?? '')
    );
  };

  const estimateClipDuration = (clip: QueuedClip): number => {
    const d = getDraft(clip);
    const baseKillsSpan =
      clip.last_kill_tick > clip.first_kill_tick
        ? (clip.last_kill_tick - clip.first_kill_tick) / 64
        : Math.max(2, clip.duration_sec - 4);
    return Math.max(2, baseKillsSpan + (d.pre_roll_sec || 0) + (d.post_roll_sec || 0));
  };

  const totalDurationSec = useMemo(
    () => clips.reduce((acc, c) => acc + estimateClipDuration(c), 0),
    [clips, drafts],
  );

  const handleSaveClip = async (clip: QueuedClip) => {
    const d = getDraft(clip);
    setSavingId(clip.clip_id);
    try {
      await api.updateClip(clip.clip_id, {
        pre_roll_sec: d.pre_roll_sec,
        post_roll_sec: d.post_roll_sec,
        note: d.note,
      });
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[clip.clip_id];
        return next;
      });
      await onRefreshClips();
      onToast('success', '已保存片段参数与备注');
    } catch (err) {
      onToast('error', '保存失败', err instanceof Error ? err.message : String(err));
    } finally {
      setSavingId(null);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= clips.length || reordering) return;
    const nextOrder = [...clips];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIndex, 0, moved);

    setReordering(true);
    try {
      await api.reorderClips(nextOrder.map((c) => c.clip_id));
      await onRefreshClips();
    } catch (err) {
      onToast('error', '调整顺序失败', err instanceof Error ? err.message : String(err));
    } finally {
      setReordering(false);
    }
  };

  const handleRemove = async (clip: QueuedClip) => {
    try {
      await api.deleteClip(clip.clip_id);
      await onRefreshClips();
      onToast('info', '已从集锦清单移除', `${clip.player_name} · ${clip.title}`);
    } catch (err) {
      onToast('error', '移除失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCopyCommand = async (clip: QueuedClip) => {
    const tick = clip.custom_start_tick ?? clip.start_tick;
    const cmd = buildCs2JumpCommand(clip.demo_path || clip.demo_filename, tick, clip.player_name);
    const ok = await copyToClipboard(cmd);
    if (ok) onToast('success', '已复制 CS2 跳转命令', cmd);
  };

  return (
    <div className="p-5 max-w-[1380px] mx-auto space-y-5">
      {/* Compilation Summary Banner */}
      <div className="rounded-2xl bg-gradient-to-r from-[#121722] via-[#171e2d] to-[#121722] border border-amber-500/35 p-5 flex flex-wrap items-center justify-between gap-4 shadow-[0_0_28px_rgba(245,158,11,0.08)]">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
            <Clapperboard className="w-6 h-6 text-amber-400" />
          </div>
          <div>
            <h2 className="text-base font-black text-slate-50">
              当前视频集锦编排队列
            </h2>
            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-400 mt-1">
              <span className="inline-flex items-center gap-1.5">
                <Flame className="w-3.5 h-3.5 text-amber-400" />
                已入选片段:{' '}
                <strong className="font-mono-num text-amber-300 text-sm">{clips.length}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-sky-400" />
                预估成片总时长:{' '}
                <strong className="font-mono-num text-sky-300 text-sm">
                  {formatDuration(totalDurationSec)}
                </strong>
              </span>
            </div>
          </div>
        </div>

        <button
          onClick={onOpenExport}
          disabled={clips.length === 0}
          className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-[#0b0e14] font-black text-xs shadow-[0_0_20px_rgba(245,158,11,0.3)] transition-all cursor-pointer disabled:opacity-40"
        >
          <Download className="w-4 h-4 stroke-[2.5]" />
          <span>打开导出工作台 (.cfg / HLAE / EDL / CSV)</span>
        </button>
      </div>

      {/* Queue List */}
      {loading && clips.length === 0 ? (
        <div className="py-20 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
          <span className="text-xs">正在加载集锦清单...</span>
        </div>
      ) : clips.length === 0 ? (
        <div className="rounded-2xl bg-[#121722] border border-dashed border-slate-700/80 py-20 px-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-red-500/10 border border-red-500/30 flex items-center justify-center mx-auto">
            <Clapperboard className="w-7 h-7 text-red-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-100">还没有收藏任何集锦片段</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              去「高光发现」挑选你的五杀、四杀、残局或盲狙片段并点击「加入清单」，即可在这里编排剪辑顺序并一键导出录制脚本。
            </p>
          </div>
          <button
            onClick={onGoToHighlights}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer"
          >
            <Flame className="w-4 h-4" />
            <span>前往高光发现挑选素材</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {clips.map((clip, idx) => {
            const draft = getDraft(clip);
            const dirty = isDirty(clip);
            const mapMeta = getMapMeta(clip.map_name);
            const tier = getScoreTier(clip.score);
            const estDur = estimateClipDuration(clip);

            return (
              <div
                key={clip.clip_id}
                className="rounded-xl bg-[#121722] border border-slate-800 hover:border-slate-700 p-4 flex flex-col lg:flex-row gap-4 transition-colors"
              >
                {/* Order & Move Controls */}
                <div className="flex lg:flex-col items-center justify-between lg:justify-center gap-1.5 shrink-0 lg:w-14 lg:border-r lg:border-slate-800/80 lg:pr-3">
                  <span className="font-mono-num text-base font-black text-amber-400">
                    #{String(idx + 1).padStart(2, '0')}
                  </span>
                  <div className="flex lg:flex-col gap-1">
                    <button
                      onClick={() => handleMove(idx, -1)}
                      disabled={idx === 0 || reordering}
                      title="上移"
                      className="p-1 rounded bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => handleMove(idx, 1)}
                      disabled={idx === clips.length - 1 || reordering}
                      title="下移"
                      className="p-1 rounded bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 disabled:opacity-30 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Main Clip Info + Inline Controls */}
                <div className="flex-1 min-w-0 space-y-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-mono-num font-black border ${tier.badgeClass}`}
                        >
                          热度 {Math.round(clip.score)}
                        </span>
                        <span className="px-2 py-0.5 rounded text-[11px] font-bold bg-amber-500/15 text-amber-300 border border-amber-500/35">
                          {formatCategoryLabel(clip.category)}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded text-[11px] font-semibold border ${mapMeta.bgClass} ${mapMeta.borderClass} ${mapMeta.textClass}`}
                        >
                          {clip.map_name} · R{clip.round_num}
                        </span>
                        <span className="font-mono-num text-[11px] text-sky-300">
                          预估 {formatShortSec(estDur)}
                        </span>
                      </div>

                      <h3 className="text-sm font-bold text-slate-100 mt-1.5">
                        <span className="text-amber-400 mr-1.5">{clip.player_name}</span>
                        <span>{clip.title}</span>
                      </h3>
                      <div className="text-[11px] font-mono-num text-slate-500 mt-0.5 truncate">
                        {clip.demo_filename} · Tick {clip.custom_start_tick ?? clip.start_tick} →{' '}
                        {clip.custom_end_tick ?? clip.end_tick}
                      </div>
                    </div>

                    {/* Quick Actions */}
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        onClick={() =>
                          onOpenRadar({
                            demoId: clip.demo_id,
                            demoFilename: clip.demo_filename,
                            demoPath: clip.demo_path,
                            mapName: clip.map_name,
                            startTick: clip.custom_start_tick ?? clip.start_tick,
                            endTick: clip.custom_end_tick ?? clip.end_tick,
                            focusPlayer: clip.player_name,
                            roundNum: clip.round_num,
                            title: clip.title,
                            highlight: clip,
                          })
                        }
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1b2232] hover:bg-amber-500/20 hover:text-amber-300 text-slate-200 border border-slate-700 text-xs font-semibold cursor-pointer"
                      >
                        <Radar className="w-3.5 h-3.5" />
                        <span>2D 预览</span>
                      </button>

                      <button
                        onClick={() => handleCopyCommand(clip)}
                        title="复制 CS2 命令"
                        className="p-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
                      >
                        <Copy className="w-3.5 h-3.5" />
                      </button>

                      <button
                        onClick={() => handleRemove(clip)}
                        title="从集锦清单删除"
                        className="p-1.5 rounded-lg bg-[#1b2232] hover:bg-red-500/20 text-slate-400 hover:text-red-400 border border-slate-700 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {/* Per-Clip Pre-roll / Post-roll / Editor Note */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 pt-2.5 border-t border-slate-800/80 items-end">
                    <div className="sm:col-span-2">
                      <label className="block text-[10px] text-slate-400 mb-1">
                        前摇 Pre-roll (秒)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        step={0.5}
                        value={draft.pre_roll_sec}
                        onChange={(e) =>
                          updateDraft(clip, { pre_roll_sec: Math.max(0, Number(e.target.value)) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs font-mono-num text-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <label className="block text-[10px] text-slate-400 mb-1">
                        后摇 Post-roll (秒)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        step={0.5}
                        value={draft.post_roll_sec}
                        onChange={(e) =>
                          updateDraft(clip, { post_roll_sec: Math.max(0, Number(e.target.value)) })
                        }
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs font-mono-num text-slate-100"
                      />
                    </div>

                    <div className="sm:col-span-6">
                      <label className="flex items-center gap-1 text-[10px] text-slate-400 mb-1">
                        <StickyNote className="w-3 h-3 text-amber-400" />
                        剪辑师备注 (将写入 EDL / CSV / CFG 注释)
                      </label>
                      <input
                        type="text"
                        value={draft.note}
                        onChange={(e) => updateDraft(clip, { note: e.target.value })}
                        placeholder="添加转场、变速或 BGM 卡点说明..."
                        className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs text-slate-200 placeholder:text-slate-600"
                      />
                    </div>

                    <div className="sm:col-span-2">
                      <button
                        onClick={() => handleSaveClip(clip)}
                        disabled={!dirty || savingId === clip.clip_id}
                        className={`w-full py-1.5 px-3 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 border transition-colors cursor-pointer ${
                          dirty
                            ? 'bg-amber-500 hover:bg-amber-400 text-[#0b0e14] border-amber-400'
                            : 'bg-[#0b0e14] text-slate-500 border-slate-800 cursor-not-allowed'
                        }`}
                      >
                        {savingId === clip.clip_id ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : dirty ? (
                          <Save className="w-3.5 h-3.5" />
                        ) : (
                          <Check className="w-3.5 h-3.5" />
                        )}
                        <span>{dirty ? '保存修改' : '已同步'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
