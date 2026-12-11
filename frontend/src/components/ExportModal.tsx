import React, { useEffect, useState } from 'react';
import {
  X,
  Terminal,
  Film,
  Copy,
  Download,
  Loader2,
  Check,
  Sparkles,
  FileCode2,
  FolderCheck,
} from 'lucide-react';
import { api } from '../api';
import type { QueuedClip } from '../types';
import { copyToClipboard, downloadTextFile } from '../utils/format';

interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  clips: QueuedClip[];
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const FPS_OPTIONS = [60, 120, 240, 300];

function renderHighlightedCfg(code: string): React.ReactNode {
  const lines = code.split('\n');
  return lines.map((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('//') || trimmed.startsWith('#')) {
      return (
        <div key={idx} className="text-slate-500">
          {line || ' '}
        </div>
      );
    }
    if (trimmed.startsWith('mirv_') || trimmed.includes('mirv_')) {
      return (
        <div key={idx} className="text-purple-300">
          {line}
        </div>
      );
    }
    if (trimmed.startsWith('playdemo') || trimmed.startsWith('demo_gototick') || trimmed.startsWith('alias')) {
      return (
        <div key={idx} className="text-amber-300">
          {line}
        </div>
      );
    }
    if (
      trimmed.startsWith('cl_draw_only_deathnotices') ||
      trimmed.startsWith('spec_show_xray') ||
      trimmed.startsWith('host_framerate') ||
      trimmed.startsWith('sv_')
    ) {
      return (
        <div key={idx} className="text-sky-300">
          {line}
        </div>
      );
    }
    return (
      <div key={idx} className="text-slate-200">
        {line || ' '}
      </div>
    );
  });
}

export const ExportModal: React.FC<ExportModalProps> = ({
  open,
  onClose,
  clips,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<'cfg' | 'edl'>('cfg');
  const [selectedClipIds, setSelectedClipIds] = useState<number[]>([]);

  // Tab 1: CFG / HLAE options
  const [hideHud, setHideHud] = useState(true);
  const [disableXray, setDisableXray] = useState(true);
  const [hlaeMode, setHlaeMode] = useState(false);
  const [fps, setFps] = useState(120);

  const [cfgLoading, setCfgLoading] = useState(false);
  const [cfgResult, setCfgResult] = useState<{
    filename: string;
    content: string;
    saved_path?: string | null;
  } | null>(null);

  // Tab 2: EDL / CSV / JSON options
  const [edlFormat, setEdlFormat] = useState<'edl' | 'csv' | 'json'>('edl');
  const [edlLoading, setEdlLoading] = useState(false);
  const [edlResult, setEdlResult] = useState<{
    filename: string;
    content: string;
  } | null>(null);

  const [copied, setCopied] = useState(false);

  // Sync selected clip IDs whenever modal opens or clips list updates
  useEffect(() => {
    if (open) {
      setSelectedClipIds(clips.map((c) => c.clip_id));
    }
  }, [open, clips]);

  const generateCfg = async (ids: number[]) => {
    if (ids.length === 0) {
      setCfgResult(null);
      return;
    }
    setCfgLoading(true);
    try {
      const res = await api.exportCfg({
        clip_ids: ids,
        hide_hud: hideHud,
        xray: !disableXray,
        hlae_mode: hlaeMode,
        fps,
      });
      setCfgResult(res);
    } catch (err) {
      onToast(
        'error',
        '生成 CS2 录制脚本失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setCfgLoading(false);
    }
  };

  const generateEdl = async (ids: number[]) => {
    if (ids.length === 0) {
      setEdlResult(null);
      return;
    }
    setEdlLoading(true);
    try {
      const res = await api.exportEdl({
        clip_ids: ids,
        format: edlFormat,
      });
      setEdlResult(res);
    } catch (err) {
      onToast(
        'error',
        '生成剪辑时间轴失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setEdlLoading(false);
    }
  };

  // Auto-refresh preview when options change while modal is open
  useEffect(() => {
    if (!open || selectedClipIds.length === 0) return;
    if (activeTab === 'cfg') {
      generateCfg(selectedClipIds);
    } else {
      generateEdl(selectedClipIds);
    }
  }, [open, activeTab, selectedClipIds, hideHud, disableXray, hlaeMode, fps, edlFormat]);

  if (!open) return null;

  const toggleClipId = (id: number) => {
    setSelectedClipIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const activeContent = activeTab === 'cfg' ? cfgResult?.content || '' : edlResult?.content || '';
  const activeFilename =
    activeTab === 'cfg'
      ? cfgResult?.filename || 'fragclip_record.cfg'
      : edlResult?.filename || `fragclip_timeline.${edlFormat}`;

  const handleCopy = async () => {
    if (!activeContent) return;
    const ok = await copyToClipboard(activeContent);
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
      onToast('success', '已复制到剪贴板', activeFilename);
    }
  };

  const handleDownload = () => {
    if (!activeContent) return;
    const mime =
      activeTab === 'edl' && edlFormat === 'json'
        ? 'application/json;charset=utf-8'
        : activeTab === 'edl' && edlFormat === 'csv'
          ? 'text/csv;charset=utf-8'
          : 'text/plain;charset=utf-8';
    downloadTextFile(activeFilename, activeContent, mime);
    onToast('success', '导出文件已开始下载', activeFilename);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-xs p-4">
      <div className="w-full max-w-[1040px] max-h-[88vh] rounded-2xl bg-[#121722] border border-slate-700/90 shadow-2xl flex flex-col overflow-hidden">
        {/* Modal Header */}
        <div className="px-5 py-4 bg-[#0b0e14]/90 border-b border-slate-800 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
              <Sparkles className="w-5 h-5 text-amber-400" />
            </div>
            <div>
              <h2 className="text-sm font-black text-slate-50">
                导出集锦录制脚本 & 剪辑工程时间轴
              </h2>
              <p className="text-[11px] text-slate-400">
                已勾选 {selectedClipIds.length} / {clips.length} 个高光片段，实时生成专业集锦脚本
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-5 pt-3 bg-[#121722] border-b border-slate-800 flex items-center gap-2">
          <button
            onClick={() => setActiveTab('cfg')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-colors cursor-pointer ${
              activeTab === 'cfg'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Terminal className="w-4 h-4" />
            <span>CS2 录制脚本 (.cfg / HLAE)</span>
          </button>
          <button
            onClick={() => setActiveTab('edl')}
            className={`px-4 py-2.5 text-xs font-bold border-b-2 flex items-center gap-2 transition-colors cursor-pointer ${
              activeTab === 'edl'
                ? 'border-amber-400 text-amber-300'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Film className="w-4 h-4" />
            <span>剪辑时间轴标记 (EDL / CSV / JSON)</span>
          </button>
        </div>

        {/* Body */}
        {clips.length === 0 ? (
          <div className="p-14 text-center space-y-2">
            <FileCode2 className="w-10 h-10 text-slate-600 mx-auto" />
            <div className="text-sm font-bold text-slate-300">集锦清单目前为空</div>
            <p className="text-xs text-slate-500">
              请先在「高光发现」或「2D 战术回放」中将精彩操作加入集锦清单，再进行一键导出。
            </p>
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 overflow-hidden">
            {/* Left Options Column */}
            <div className="lg:col-span-5 border-b lg:border-b-0 lg:border-r border-slate-800 p-4 overflow-y-auto space-y-4">
              {activeTab === 'cfg' ? (
                <div className="space-y-3">
                  <div className="text-xs font-bold text-slate-200">CS2 / HLAE 录屏参数</div>

                  <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#0b0e14] border border-slate-800 cursor-pointer hover:border-slate-700">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">仅显示击杀提示</div>
                      <div className="text-[11px] font-mono-num text-sky-400 mt-0.5">
                        cl_draw_only_deathnotices 1
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={hideHud}
                      onChange={(e) => setHideHud(e.target.checked)}
                      className="accent-amber-500 w-4 h-4 mt-0.5"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#0b0e14] border border-slate-800 cursor-pointer hover:border-slate-700">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">关闭透视轮廓</div>
                      <div className="text-[11px] font-mono-num text-sky-400 mt-0.5">
                        spec_show_xray 0
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={disableXray}
                      onChange={(e) => setDisableXray(e.target.checked)}
                      className="accent-amber-500 w-4 h-4 mt-0.5"
                    />
                  </label>

                  <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-[#0b0e14] border border-slate-800 cursor-pointer hover:border-slate-700">
                    <div>
                      <div className="text-xs font-semibold text-slate-100">HLAE `mirv` 电影模式</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        注入 mirv_streams / mirv_deathmsg 高光击杀锁定命令
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={hlaeMode}
                      onChange={(e) => setHlaeMode(e.target.checked)}
                      className="accent-amber-500 w-4 h-4 mt-0.5"
                    />
                  </label>

                  <div className="p-3 rounded-xl bg-[#0b0e14] border border-slate-800 space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-200">目标录制帧率 (FPS)</span>
                      <span className="font-mono-num font-bold text-amber-400">{fps} FPS</span>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {FPS_OPTIONS.map((f) => (
                        <button
                          key={f}
                          onClick={() => setFps(f)}
                          className={`py-1.5 rounded-lg text-xs font-mono-num font-bold border cursor-pointer transition-colors ${
                            fps === f
                              ? 'bg-amber-500 text-[#0b0e14] border-amber-400'
                              : 'bg-[#1b2232] text-slate-300 border-slate-700 hover:border-slate-500'
                          }`}
                        >
                          {f}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-2.5">
                  <div className="text-xs font-bold text-slate-200">选择剪辑软件时间轴格式</div>

                  {(
                    [
                      {
                        id: 'edl',
                        title: 'EDL (CMX 3600 时间轴)',
                        desc: '适用于 Premiere Pro / DaVinci Resolve，直接导入片段入出点与标记',
                      },
                      {
                        id: 'csv',
                        title: 'CSV 剪辑清单表格',
                        desc: '适用于 剪映 / Excel / 团队分工，包含 Tick、时长、击杀与备注',
                      },
                      {
                        id: 'json',
                        title: 'JSON 结构化工程数据',
                        desc: '适用于 After Effects 脚本、自动化 FFmpeg / HLAE 批量渲染',
                      },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      onClick={() => setEdlFormat(opt.id)}
                      className={`w-full p-3 rounded-xl border text-left transition-all cursor-pointer ${
                        edlFormat === opt.id
                          ? 'bg-amber-500/12 border-amber-500/50 text-amber-100'
                          : 'bg-[#0b0e14] border-slate-800 hover:border-slate-700 text-slate-300'
                      }`}
                    >
                      <div className="text-xs font-bold">{opt.title}</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">{opt.desc}</div>
                    </button>
                  ))}
                </div>
              )}

              {/* Clip selection checklist */}
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-300">包含片段 ({selectedClipIds.length})</span>
                  <button
                    onClick={() =>
                      setSelectedClipIds(
                        selectedClipIds.length === clips.length ? [] : clips.map((c) => c.clip_id),
                      )
                    }
                    className="text-[11px] text-amber-400 hover:underline cursor-pointer"
                  >
                    {selectedClipIds.length === clips.length ? '取消全选' : '全选全部'}
                  </button>
                </div>
                <div className="space-y-1 max-h-[170px] overflow-y-auto pr-1">
                  {clips.map((c, i) => {
                    const checked = selectedClipIds.includes(c.clip_id);
                    return (
                      <label
                        key={c.clip_id}
                        className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-800/80 text-xs cursor-pointer"
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleClipId(c.clip_id)}
                          className="accent-amber-500"
                        />
                        <span className="font-mono-num text-[10px] text-slate-500">
                          #{String(i + 1).padStart(2, '0')}
                        </span>
                        <span className="truncate flex-1 text-slate-200">
                          {c.player_name} · {c.title}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Right Live Code Preview Column */}
            <div className="lg:col-span-7 flex flex-col min-h-[300px] bg-[#090c12]">
              <div className="px-4 py-2.5 bg-[#0b0e14] border-b border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-mono-num text-xs font-bold text-amber-300 truncate">
                    {activeFilename}
                  </span>
                  {activeTab === 'cfg' && cfgResult?.saved_path && (
                    <span
                      title={cfgResult.saved_path}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/12 text-emerald-300 border border-emerald-500/30 text-[10px] truncate max-w-[240px]"
                    >
                      <FolderCheck className="w-3 h-3 shrink-0" />
                      已保存本地
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={handleCopy}
                    disabled={!activeContent}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold cursor-pointer disabled:opacity-40"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copied ? '已复制' : '复制内容'}</span>
                  </button>

                  <button
                    onClick={handleDownload}
                    disabled={!activeContent}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer disabled:opacity-40"
                  >
                    <Download className="w-3.5 h-3.5 stroke-[2.5]" />
                    <span>下载文件</span>
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-4 font-mono-num text-xs leading-relaxed">
                {(activeTab === 'cfg' && cfgLoading) || (activeTab === 'edl' && edlLoading) ? (
                  <div className="h-full flex flex-col items-center justify-center gap-2 text-slate-400">
                    <Loader2 className="w-6 h-6 animate-spin text-amber-400" />
                    <span>正在实时编译导出脚本...</span>
                  </div>
                ) : selectedClipIds.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-slate-500">
                    请在左侧至少勾选 1 个片段以生成导出预览
                  </div>
                ) : activeTab === 'cfg' ? (
                  <pre className="whitespace-pre-wrap break-all m-0">
                    {renderHighlightedCfg(activeContent)}
                  </pre>
                ) : (
                  <pre className="whitespace-pre-wrap break-all m-0 text-slate-200">
                    {activeContent}
                  </pre>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
