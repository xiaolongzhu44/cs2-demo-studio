import React, { useMemo, useRef, useState } from 'react';
import {
  Search,
  Sparkles,
  FolderOpen,
  Trash2,
  Loader2,
  CheckCircle2,
  AlertTriangle,
  Flame,
  Filter,
  HardDrive,
  ChevronRight,
  Layers,
  StopCircle,
  ClipboardCheck,
  Compass,
} from 'lucide-react';
import { api } from '../api';
import type { DemoSummary, HighlightClip, RadarTarget, ReviewTarget } from '../types';
import {
  formatBytes,
  formatDate,
  formatDuration,
  formatEngineLabel,
  getMapMeta,
  KNOWN_MAPS,
} from '../utils/format';
import { DemoDetailDrawer } from '../components/DemoDetailDrawer';

interface DemoLibraryViewProps {
  demos: DemoSummary[];
  loading: boolean;
  queuedHighlightIds: Set<number>;
  onRefresh: () => Promise<void>;
  onGoToScanner: () => void;
  onOpenRadar: (target: RadarTarget) => void;
  onOpenReview: (target: ReviewTarget) => void;
  onOpenTSide: (demoId: number) => void;
  onAddClip: (highlight: HighlightClip) => Promise<void>;
  onFilterPlayerHighlights: (playerName: string) => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export const DemoLibraryView: React.FC<DemoLibraryViewProps> = ({
  demos,
  loading,
  queuedHighlightIds,
  onRefresh,
  onGoToScanner,
  onOpenRadar,
  onOpenReview,
  onOpenTSide,
  onAddClip,
  onFilterPlayerHighlights,
  onToast,
}) => {
  const [query, setQuery] = useState('');
  const [mapFilter, setMapFilter] = useState('');
  const [extFilter, setExtFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'parsed' | 'unparsed'>('all');

  const [parsingIds, setParsingIds] = useState<Set<number>>(new Set());
  const [batchParsing, setBatchParsing] = useState<{ current: number; total: number } | null>(null);
  const cancelBatchRef = useRef(false);

  const [selectedDemoId, setSelectedDemoId] = useState<number | null>(null);

  const availableMaps = useMemo(() => {
    const mapSet = new Set<string>(KNOWN_MAPS.map((m) => m.code));
    demos.forEach((d) => {
      if (d.map_name) mapSet.add(d.map_name);
    });
    return Array.from(mapSet);
  }, [demos]);

  const filteredDemos = useMemo(() => {
    const q = query.trim().toLowerCase();
    return demos.filter((d) => {
      if (q) {
        const hay = `${d.filename} ${d.map_name} ${d.server_name} ${d.client_name} ${d.path}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (mapFilter && (d.map_name || '').toLowerCase() !== mapFilter.toLowerCase()) {
        return false;
      }
      if (extFilter && (d.ext || '').toLowerCase() !== extFilter.toLowerCase()) {
        return false;
      }
      if (statusFilter === 'parsed' && !d.parsed) return false;
      if (statusFilter === 'unparsed' && d.parsed) return false;
      return true;
    });
  }, [demos, query, mapFilter, extFilter, statusFilter]);

  const unparsedVisible = useMemo(
    () => filteredDemos.filter((d) => !d.parsed),
    [filteredDemos],
  );

  const handleParseOne = async (e: React.MouseEvent, demo: DemoSummary) => {
    e.stopPropagation();
    if (parsingIds.has(demo.id)) return;
    setParsingIds((prev) => new Set(prev).add(demo.id));
    try {
      const res = await api.parseDemo(demo.id, demo.parsed);
      onToast(
        'success',
        `解析完成: ${demo.filename}`,
        `发现 ${res.highlights?.length ?? 0} 个高光片段`,
      );
      await onRefresh();
    } catch (err) {
      onToast(
        'error',
        `解析失败: ${demo.filename}`,
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setParsingIds((prev) => {
        const next = new Set(prev);
        next.delete(demo.id);
        return next;
      });
    }
  };

  const handleBatchParse = async () => {
    const targets = unparsedVisible.length > 0 ? unparsedVisible : filteredDemos;
    if (targets.length === 0) {
      onToast('info', '没有可解析的 Demo');
      return;
    }
    cancelBatchRef.current = false;
    setBatchParsing({ current: 0, total: targets.length });
    let successCount = 0;
    let totalHighlights = 0;

    for (let i = 0; i < targets.length; i++) {
      if (cancelBatchRef.current) break;
      const d = targets[i];
      setBatchParsing({ current: i + 1, total: targets.length });
      setParsingIds((prev) => new Set(prev).add(d.id));
      try {
        const res = await api.parseDemo(d.id);
        successCount++;
        totalHighlights += res.highlights?.length ?? 0;
      } catch {
        // Continue to next demo
      } finally {
        setParsingIds((prev) => {
          const next = new Set(prev);
          next.delete(d.id);
          return next;
        });
      }
    }

    setBatchParsing(null);
    await onRefresh();
    onToast(
      'success',
      cancelBatchRef.current ? '批量解析已中止' : '批量解析完成',
      `成功解析 ${successCount}/${targets.length} 个 Demo，共提取 ${totalHighlights} 个高光片段`,
    );
  };

  const handleOpenFolder = async (e: React.MouseEvent, path: string) => {
    e.stopPropagation();
    try {
      await api.openFolder(path);
    } catch (err) {
      onToast('error', '打开目录失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleDelete = async (e: React.MouseEvent, demo: DemoSummary) => {
    e.stopPropagation();
    try {
      await api.deleteDemo(demo.id);
      onToast('info', '已从库中移除记录', `${demo.filename}（不会删除本地原文件）`);
      await onRefresh();
    } catch (err) {
      onToast('error', '移除失败', err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div className="p-5 max-w-[1480px] mx-auto space-y-4">
      {/* Filter & Batch Bar */}
      <div className="rounded-xl bg-[#121722] border border-slate-800/90 p-3.5 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索文件名、服务器、地图或路径..."
            className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500"
          />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <Filter className="w-3.5 h-3.5 text-slate-500 hidden sm:block" />

          <select
            value={mapFilter}
            onChange={(e) => setMapFilter(e.target.value)}
            className="px-2.5 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
          >
            <option value="">全部地图</option>
            {availableMaps.map((m) => (
              <option key={m} value={m}>
                {m} ({getMapMeta(m).cnName})
              </option>
            ))}
          </select>

          <select
            value={extFilter}
            onChange={(e) => setExtFilter(e.target.value)}
            className="px-2.5 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 text-xs text-slate-200 focus:border-amber-500/60 focus:outline-none"
          >
            <option value="">全部后缀</option>
            <option value=".dem">.dem</option>
            <option value=".demo">.demo</option>
            <option value=".zip">.zip (完美/压缩包)</option>
          </select>

          <div className="inline-flex rounded-lg bg-[#0b0e14] border border-slate-700/80 p-0.5 text-xs">
            {(
              [
                ['all', '全部'],
                ['parsed', '已解析'],
                ['unparsed', '未解析'],
              ] as const
            ).map(([val, label]) => (
              <button
                key={val}
                onClick={() => setStatusFilter(val)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                  statusFilter === val
                    ? 'bg-amber-500 text-[#0b0e14] font-bold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {batchParsing ? (
            <button
              onClick={() => {
                cancelBatchRef.current = true;
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/40 text-xs font-bold cursor-pointer"
            >
              <StopCircle className="w-3.5 h-3.5" />
              <span>
                停止批量解析 ({batchParsing.current}/{batchParsing.total})
              </span>
            </button>
          ) : (
            <button
              onClick={handleBatchParse}
              disabled={filteredDemos.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black transition-colors cursor-pointer disabled:opacity-40"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>
                {unparsedVisible.length > 0
                  ? `批量解析 (${unparsedVisible.length})`
                  : '批量重新解析'}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Demo List / Table */}
      {loading && demos.length === 0 ? (
        <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
          <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
          <span className="text-xs">正在加载本地 Demo 库...</span>
        </div>
      ) : demos.length === 0 ? (
        <div className="rounded-2xl bg-[#121722] border border-dashed border-slate-700/80 py-20 px-6 text-center space-y-4">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-center mx-auto">
            <HardDrive className="w-7 h-7 text-amber-400" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-100">Demo 库目前为空</h3>
            <p className="text-xs text-slate-400 mt-1 max-w-md mx-auto">
              请先前往「硬盘扫描」检索电脑中的 `.dem`、`.demo` 与完美平台 `.zip` CS2 录像文件，支持全盘扫描与快捷目录一键导入。
            </p>
          </div>
          <button
            onClick={onGoToScanner}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer"
          >
            <HardDrive className="w-4 h-4" />
            <span>立即去扫描硬盘</span>
          </button>
        </div>
      ) : filteredDemos.length === 0 ? (
        <div className="rounded-xl bg-[#121722] border border-slate-800 py-16 text-center text-xs text-slate-400">
          没有匹配当前筛选条件的 Demo 文件，请调整搜索关键字或过滤条件。
        </div>
      ) : (
        <div className="rounded-xl bg-[#121722] border border-slate-800/90 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#0b0e14]/80 border-b border-slate-800 text-[11px] font-semibold text-slate-400 uppercase tracking-wider">
                  <th className="py-3 px-4">地图 & 引擎</th>
                  <th className="py-3 px-3">文件名 / 服务器</th>
                  <th className="py-3 px-3 text-center">比分</th>
                  <th className="py-3 px-3 text-right">大小 / 时长</th>
                  <th className="py-3 px-3">修改时间</th>
                  <th className="py-3 px-3 text-center">高光状态</th>
                  <th className="py-3 px-4 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70 text-xs">
                {filteredDemos.map((demo) => {
                  const mapMeta = getMapMeta(demo.map_name);
                  const isParsing = parsingIds.has(demo.id);
                  const isSource2 = (demo.engine || '').toLowerCase().includes('2') || (demo.engine || '').toLowerCase().includes('cs2');
                  const isZipArchive = ['.zip', '.gz', '.bz2'].includes((demo.ext || '').toLowerCase());
                  const isWmpvp =
                    (demo.server_name || '').includes('完美') ||
                    (demo.path || '').toLowerCase().includes('wmpvp');

                  return (
                    <tr
                      key={demo.id}
                      onClick={() => setSelectedDemoId(demo.id)}
                      className="group hover:bg-[#1b2232]/75 transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="flex flex-col gap-1">
                          <span
                            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded text-[11px] font-bold border w-fit ${mapMeta.bgClass} ${mapMeta.borderClass} ${mapMeta.textClass}`}
                          >
                            <span>{demo.map_name || '未知地图'}</span>
                            <span className="opacity-75 font-normal">{mapMeta.cnName}</span>
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] font-mono-num font-semibold border ${
                                isSource2
                                  ? 'bg-sky-500/12 text-sky-300 border-sky-500/30'
                                  : 'bg-slate-800 text-slate-400 border-slate-700'
                              }`}
                            >
                              {formatEngineLabel(demo.engine)}
                            </span>
                            <span
                              className={`px-1.5 py-0.2 rounded text-[10px] font-mono-num border ${
                                isZipArchive
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40 font-bold'
                                  : 'bg-[#0b0e14] text-slate-400 border-slate-800'
                              }`}
                            >
                              {isZipArchive ? `ZIP (${demo.ext})` : demo.ext || '.dem'}
                            </span>
                            {isWmpvp && (
                              <span className="px-1.5 py-0.2 rounded text-[10px] font-bold bg-red-500/15 text-red-300 border border-red-500/35">
                                完美平台
                              </span>
                            )}
                          </div>
                        </div>
                      </td>

                      <td className="py-3 px-3 max-w-[320px]">
                        <div className="font-mono-num font-semibold text-slate-100 group-hover:text-amber-300 transition-colors truncate" title={demo.filename}>
                          {demo.filename}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5" title={demo.server_name || demo.path}>
                          {demo.server_name || demo.path}
                        </div>
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap font-mono-num">
                        {demo.parsed || demo.score_ct > 0 || demo.score_t > 0 ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0b0e14] border border-slate-800 font-bold">
                            <span className="text-[#38bdf8]">{demo.score_ct}</span>
                            <span className="text-slate-600">:</span>
                            <span className="text-[#fb923c]">{demo.score_t}</span>
                          </span>
                        ) : (
                          <span className="text-slate-600">-</span>
                        )}
                      </td>

                      <td className="py-3 px-3 text-right whitespace-nowrap font-mono-num">
                        <div className="text-slate-200">{formatBytes(demo.size_bytes)}</div>
                        <div className="text-[11px] text-slate-500">
                          {demo.duration_sec > 0 ? formatDuration(demo.duration_sec) : `${demo.tickrate || 64}t`}
                        </div>
                      </td>

                      <td className="py-3 px-3 whitespace-nowrap font-mono-num text-[11px] text-slate-400">
                        {formatDate(demo.mtime)}
                      </td>

                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {demo.parse_error ? (
                          <span
                            title={demo.parse_error}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 border border-red-500/40 text-[11px] font-semibold"
                          >
                            <AlertTriangle className="w-3 h-3" />
                            解析异常
                          </span>
                        ) : demo.parsed ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-amber-500/15 text-amber-300 border border-amber-500/35 text-[11px] font-mono-num font-bold">
                            <Flame className="w-3 h-3" />
                            {demo.highlight_count} 高光
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800/90 text-slate-400 border border-slate-700 text-[11px]">
                            待解析
                          </span>
                        )}
                      </td>

                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenTSide(demo.id);
                            }}
                            title="进入 T 侧进攻角色与自由人/瘤子鉴定分析"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-purple-500/12 hover:bg-purple-500/22 text-purple-300 border-purple-500/40 transition-colors cursor-pointer"
                          >
                            <Compass className="w-3.5 h-3.5" />
                            <span>T 侧分析</span>
                          </button>

                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenReview({ demoId: demo.id });
                            }}
                            title="进入比赛复盘 (选位/路线/急停/改进建议)"
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border bg-sky-500/12 hover:bg-sky-500/22 text-sky-300 border-sky-500/40 transition-colors cursor-pointer"
                          >
                            <ClipboardCheck className="w-3.5 h-3.5" />
                            <span>进入复盘</span>
                          </button>

                          <button
                            onClick={(e) => handleParseOne(e, demo)}
                            disabled={isParsing}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold border transition-colors cursor-pointer ${
                              demo.parsed
                                ? 'bg-[#0b0e14] hover:bg-slate-800 text-slate-300 border-slate-700'
                                : 'bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border-amber-500/45'
                            }`}
                          >
                            {isParsing ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : demo.parsed ? (
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Sparkles className="w-3.5 h-3.5" />
                            )}
                            <span>{isParsing ? '解析中' : demo.parsed ? '重解析' : '解析高光'}</span>
                          </button>

                          <button
                            onClick={(e) => handleOpenFolder(e, demo.path)}
                            title="打开所在目录"
                            className="p-1.5 rounded-lg bg-[#0b0e14] hover:bg-slate-800 text-slate-400 hover:text-slate-100 border border-slate-800 cursor-pointer"
                          >
                            <FolderOpen className="w-3.5 h-3.5" />
                          </button>

                          <button
                            onClick={(e) => handleDelete(e, demo)}
                            title="从列表中移除"
                            className="p-1.5 rounded-lg bg-[#0b0e14] hover:bg-red-500/15 text-slate-500 hover:text-red-400 border border-slate-800 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>

                          <ChevronRight className="w-4 h-4 text-slate-600 group-hover:text-amber-400 transition-colors ml-0.5" />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Demo Detail Slide-Over Drawer */}
      <DemoDetailDrawer
        demoId={selectedDemoId}
        onClose={() => setSelectedDemoId(null)}
        queuedHighlightIds={queuedHighlightIds}
        onParseComplete={onRefresh}
        onOpenRadar={(target) => {
          setSelectedDemoId(null);
          onOpenRadar(target);
        }}
        onOpenReview={(target) => {
          setSelectedDemoId(null);
          onOpenReview(target);
        }}
        onOpenTSide={(id) => {
          setSelectedDemoId(null);
          onOpenTSide(id);
        }}
        onAddClip={onAddClip}
        onFilterPlayerHighlights={(name) => {
          setSelectedDemoId(null);
          onFilterPlayerHighlights(name);
        }}
        onToast={onToast}
      />
    </div>
  );
};
