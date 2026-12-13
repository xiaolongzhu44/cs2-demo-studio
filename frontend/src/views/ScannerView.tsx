import React, { useEffect, useState } from 'react';
import {
  HardDrive,
  FolderPlus,
  FolderSearch,
  Play,
  Square,
  Check,
  Sparkles,
  Plus,
  X,
  ShieldCheck,
  ArrowRight,
  Loader2,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type { DriveInfo, ScanStartPayload, ScanStatus, SuggestedPath } from '../types';

interface ScannerViewProps {
  scanStatus: ScanStatus | null;
  onStartScan: (payload: ScanStartPayload) => Promise<void>;
  onCancelScan: () => Promise<void>;
  onGoToLibrary: () => void;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

export const ScannerView: React.FC<ScannerViewProps> = ({
  scanStatus,
  onStartScan,
  onCancelScan,
  onGoToLibrary,
  onToast,
}) => {
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [suggestedPaths, setSuggestedPaths] = useState<SuggestedPath[]>([]);
  const [loadingDrives, setLoadingDrives] = useState(true);

  const [selectedPaths, setSelectedPaths] = useState<string[]>([]);
  const [customPaths, setCustomPaths] = useState<string[]>([]);
  const [manualInput, setManualInput] = useState('');

  const [extDem, setExtDem] = useState(true);
  const [extDemo, setExtDemo] = useState(true);
  const [extZip, setExtZip] = useState(true);
  const [skipSystemDirs, setSkipSystemDirs] = useState(true);
  const [pickingFolder, setPickingFolder] = useState(false);

  const isScanning =
    scanStatus?.status === 'running' || scanStatus?.status === 'pending';
  const isCompleted =
    scanStatus?.status === 'completed' || scanStatus?.status === 'done';
  const isCancelled =
    scanStatus?.status === 'cancelled' || scanStatus?.status === 'canceled';
  const isError =
    scanStatus?.status === 'error' || scanStatus?.status === 'failed';

  const loadDrives = async () => {
    setLoadingDrives(true);
    try {
      const data = await api.getDrives();
      const loadedDrives = data.drives || [];
      const loadedSuggested = data.suggested_paths || [];
      setDrives(loadedDrives);
      setSuggestedPaths(loadedSuggested);

      // Default select existing CS2/Steam suggested paths if any, else first drive
      setSelectedPaths((prev) => {
        if (prev.length > 0) return prev;
        const existingSuggested = loadedSuggested
          .filter((s) => s.exists)
          .map((s) => s.path);
        if (existingSuggested.length > 0) return existingSuggested;
        if (loadedDrives.length > 0) return [loadedDrives[0].path];
        return [];
      });
    } catch (err) {
      onToast(
        'error',
        '获取本地磁盘列表失败',
        err instanceof Error ? err.message : String(err),
      );
    } finally {
      setLoadingDrives(false);
    }
  };

  useEffect(() => {
    loadDrives();
  }, []);

  const togglePath = (path: string) => {
    setSelectedPaths((prev) =>
      prev.includes(path) ? prev.filter((p) => p !== path) : [...prev, path],
    );
  };

  const handleSelectAllDrives = () => {
    const allDrivePaths = drives.map((d) => d.path);
    const allSelected = allDrivePaths.every((p) => selectedPaths.includes(p));
    if (allSelected) {
      setSelectedPaths((prev) => prev.filter((p) => !allDrivePaths.includes(p)));
    } else {
      setSelectedPaths((prev) => Array.from(new Set([...prev, ...allDrivePaths])));
    }
  };

  const handlePickFolder = async () => {
    setPickingFolder(true);
    try {
      const res = await api.pickFolder();
      if (res?.path) {
        const clean = res.path.trim();
        if (clean) {
          setCustomPaths((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
          setSelectedPaths((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
          onToast('success', '已添加自定义目录', clean);
        }
      }
    } catch (err) {
      onToast(
        'warning',
        '无法打开系统文件夹选择器',
        '您可以直接在下方输入框手动粘贴目录路径。' +
          (err instanceof Error ? ` (${err.message})` : ''),
      );
    } finally {
      setPickingFolder(false);
    }
  };

  const handleAddManualPath = () => {
    const clean = manualInput.trim().replace(/^["']|["']$/g, '');
    if (!clean) return;
    setCustomPaths((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setSelectedPaths((prev) => (prev.includes(clean) ? prev : [...prev, clean]));
    setManualInput('');
  };

  const handleRemoveCustomPath = (path: string) => {
    setCustomPaths((prev) => prev.filter((p) => p !== path));
    setSelectedPaths((prev) => prev.filter((p) => p !== path));
  };

  const handleLaunchScan = async () => {
    const extensions: string[] = [];
    if (extDem) extensions.push('.dem');
    if (extDemo) extensions.push('.demo');
    if (extZip) extensions.push('.zip');

    if (selectedPaths.length === 0) {
      onToast('warning', '请至少选择一个磁盘或目录', '勾选硬盘盘符、快捷目录或添加自定义路径');
      return;
    }
    if (extensions.length === 0) {
      onToast('warning', '请至少勾选一种文件扩展名', '默认支持 .dem、.demo 与 .zip (完美平台压缩包)');
      return;
    }

    await onStartScan({
      paths: selectedPaths,
      extensions,
      skip_system_dirs: skipSystemDirs,
    });
  };

  return (
    <div className="p-5 max-w-[1380px] mx-auto space-y-5">
      {/* Live Scan Status Banner */}
      {scanStatus && (
        <div
          className={`rounded-xl border p-4 transition-all ${
            isScanning
              ? 'bg-[#121722] border-amber-500/50 shadow-[0_0_24px_rgba(245,158,11,0.12)]'
              : isCompleted
                ? 'bg-[#121722] border-emerald-500/45'
                : isError
                  ? 'bg-[#121722] border-red-500/50'
                  : 'bg-[#121722] border-slate-700'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3 min-w-0">
              {isScanning ? (
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center shrink-0">
                  <Loader2 className="w-5 h-5 text-amber-400 animate-spin" />
                </div>
              ) : isCompleted ? (
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
                  <CheckCircle2 className="w-5 h-5 text-emerald-400" />
                </div>
              ) : isError ? (
                <div className="w-10 h-10 rounded-xl bg-red-500/15 border border-red-500/40 flex items-center justify-center shrink-0">
                  <AlertCircle className="w-5 h-5 text-red-400" />
                </div>
              ) : (
                <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0">
                  <Square className="w-4 h-4 text-slate-400" />
                </div>
              )}

              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-bold text-slate-100">
                    {isScanning
                      ? '正在高速扫描硬盘中的 CS2 录像文件...'
                      : isCompleted
                        ? '硬盘扫描完成！录像已入库'
                        : isCancelled
                          ? '扫描已手动中止'
                          : '扫描过程中出现错误'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-mono-num font-bold bg-amber-500/15 text-amber-300 border border-amber-500/30">
                    已发现 {scanStatus.found_count} 个 Demo
                  </span>
                </div>
                <div className="text-xs text-slate-400 mt-1 flex items-center gap-3 flex-wrap">
                  <span className="font-mono-num">
                    已扫描目录: <strong className="text-slate-200">{scanStatus.scanned_dirs}</strong>
                  </span>
                  {scanStatus.current_path && (
                    <span
                      className="font-mono-num text-[11px] text-slate-500 truncate max-w-[560px]"
                      title={scanStatus.current_path}
                    >
                      当前路径: {scanStatus.current_path}
                    </span>
                  )}
                  {scanStatus.error && (
                    <span className="text-red-400">{scanStatus.error}</span>
                  )}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {isScanning ? (
                <button
                  onClick={onCancelScan}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/40 text-xs font-bold transition-colors cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>停止扫描</span>
                </button>
              ) : (
                <button
                  onClick={onGoToLibrary}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-bold transition-colors cursor-pointer"
                >
                  <span>前往 Demo 库查看 ({scanStatus.found_count})</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Animated Progress Bar */}
          <div className="mt-3.5 h-2 rounded-full bg-[#0b0e14] overflow-hidden border border-slate-800/80">
            {isScanning ? (
              <div className="h-full w-1/3 rounded-full bg-gradient-to-r from-amber-600 via-amber-400 to-orange-500 animate-[pulse_1.2s_ease-in-out_infinite] transition-all" style={{ width: '100%', opacity: 0.85 }} />
            ) : (
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  isCompleted
                    ? 'bg-emerald-500 w-full'
                    : isError
                      ? 'bg-red-500 w-full'
                      : 'bg-slate-600 w-2/3'
                }`}
              />
            )}
          </div>
        </div>
      )}

      {/* Quick Chips: Steam/CS2 Replays, Downloads, Desktop */}
      <section className="rounded-xl bg-[#121722] border border-slate-800/90 p-5">
        <div className="flex items-center justify-between gap-3 mb-3.5">
          <div>
            <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-400" />
              快捷常用目录（一键勾选 CS2 回放 / 下载 / 桌面）
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              自动探测本机 Steam CS2 replays 目录、完美/5E/FACEIT 下载目录与桌面路径
            </p>
          </div>
          <button
            onClick={loadDrives}
            disabled={loadingDrives}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-[#1b2232] hover:bg-slate-700/80 border border-slate-700 text-xs text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loadingDrives ? 'animate-spin' : ''}`} />
            <span>重新探测</span>
          </button>
        </div>

        {loadingDrives ? (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-14 rounded-lg bg-[#1b2232]/60 animate-pulse" />
            ))}
          </div>
        ) : suggestedPaths.length === 0 ? (
          <div className="text-xs text-slate-500 py-3">
            未检测到默认快捷目录，请在下方选择硬盘或手动添加目录。
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {suggestedPaths.map((sp) => {
              const checked = selectedPaths.includes(sp.path);
              return (
                <button
                  key={sp.path}
                  onClick={() => sp.exists && togglePath(sp.path)}
                  disabled={!sp.exists}
                  className={`flex items-center gap-3 p-3 rounded-lg border text-left transition-all ${
                    !sp.exists
                      ? 'bg-[#0b0e14]/40 border-slate-800/60 opacity-45 cursor-not-allowed'
                      : checked
                        ? 'bg-amber-500/12 border-amber-500/50 text-amber-100 cursor-pointer'
                        : 'bg-[#1b2232]/70 border-slate-700/70 hover:border-slate-600 text-slate-200 cursor-pointer'
                  }`}
                >
                  <div
                    className={`w-5 h-5 rounded flex items-center justify-center shrink-0 border ${
                      checked
                        ? 'bg-amber-500 border-amber-400 text-[#0b0e14]'
                        : 'bg-[#0b0e14] border-slate-600'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold truncate">{sp.label}</span>
                      {!sp.exists && (
                        <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-500">
                          不存在
                        </span>
                      )}
                    </div>
                    <div
                      className="text-[11px] font-mono-num text-slate-400 truncate mt-0.5"
                      title={sp.path}
                    >
                      {sp.path}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Local Drives + Custom Folder Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Local Drives */}
        <section className="lg:col-span-2 rounded-xl bg-[#121722] border border-slate-800/90 p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-3.5">
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <HardDrive className="w-4 h-4 text-sky-400" />
                本地磁盘分区 ({drives.length})
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                勾选需要全盘深度检索的本地硬盘，自动跳过系统目录以大幅提速
              </p>
            </div>
            {drives.length > 0 && (
              <button
                onClick={handleSelectAllDrives}
                className="px-2.5 py-1 rounded-md bg-[#1b2232] hover:bg-slate-700 text-xs text-slate-300 border border-slate-700 cursor-pointer"
              >
                全选 / 反选磁盘
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 flex-1">
            {drives.map((drive) => {
              const checked = selectedPaths.includes(drive.path);
              const usedGb = Math.max(0, drive.total_gb - drive.free_gb);
              const usedPct =
                drive.total_gb > 0 ? Math.min(100, Math.round((usedGb / drive.total_gb) * 100)) : 0;

              return (
                <button
                  key={drive.path}
                  onClick={() => togglePath(drive.path)}
                  className={`p-3.5 rounded-xl border text-left transition-all cursor-pointer ${
                    checked
                      ? 'bg-sky-500/10 border-sky-500/55 shadow-[0_0_16px_rgba(56,189,248,0.1)]'
                      : 'bg-[#1b2232]/75 border-slate-700/75 hover:border-slate-600'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`w-5 h-5 rounded flex items-center justify-center shrink-0 border ${
                          checked
                            ? 'bg-sky-400 border-sky-300 text-[#0b0e14]'
                            : 'bg-[#0b0e14] border-slate-600'
                        }`}
                      >
                        {checked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </div>
                      <span className="font-mono-num text-sm font-black text-slate-100">
                        {drive.path}
                      </span>
                      <span className="text-xs text-slate-400 truncate">
                        {drive.label || '本地磁盘'}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono-num text-slate-400 shrink-0">
                      {usedPct}%
                    </span>
                  </div>

                  {/* Space Bar */}
                  <div className="mt-3 h-1.5 rounded-full bg-[#0b0e14] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all ${
                        usedPct >= 90
                          ? 'bg-red-500'
                          : usedPct >= 75
                            ? 'bg-amber-500'
                            : 'bg-sky-400'
                      }`}
                      style={{ width: `${usedPct}%` }}
                    />
                  </div>

                  <div className="mt-2 flex items-center justify-between text-[11px] font-mono-num text-slate-400">
                    <span>可用 {drive.free_gb.toFixed(1)} GB</span>
                    <span>共 {drive.total_gb.toFixed(1)} GB</span>
                  </div>
                </button>
              );
            })}
          </div>
        </section>

        {/* Custom Directory & Scan Rules */}
        <section className="rounded-xl bg-[#121722] border border-slate-800/90 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-100 flex items-center gap-2">
                <FolderPlus className="w-4 h-4 text-amber-400" />
                自定义目录与扫描规则
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                支持标准 .dem / .demo 以及完美世界竞技平台 .zip 录像压缩包
              </p>
            </div>

            {/* Native Folder Picker + Manual Input */}
            <div className="space-y-2">
              <button
                onClick={handlePickFolder}
                disabled={pickingFolder}
                className="w-full flex items-center justify-center gap-2 py-2.5 px-3 rounded-lg bg-[#1b2232] hover:bg-slate-700/80 border border-dashed border-amber-500/45 text-xs font-semibold text-amber-300 transition-colors cursor-pointer"
              >
                {pickingFolder ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <FolderSearch className="w-4 h-4" />
                )}
                <span>选择自定义目录 (弹出系统目录选择框)</span>
              </button>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={manualInput}
                  onChange={(e) => setManualInput(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleAddManualPath()}
                  placeholder="或手动粘贴路径，例如 D:\CS2\Demos"
                  className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs font-mono-num text-slate-200 placeholder:text-slate-600"
                />
                <button
                  onClick={handleAddManualPath}
                  className="px-3 py-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>添加</span>
                </button>
              </div>

              {customPaths.length > 0 && (
                <div className="space-y-1.5 pt-1 max-h-32 overflow-y-auto">
                  {customPaths.map((cp) => (
                    <div
                      key={cp}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] font-mono-num text-amber-200"
                    >
                      <span className="truncate" title={cp}>
                        {cp}
                      </span>
                      <button
                        onClick={() => handleRemoveCustomPath(cp)}
                        className="text-amber-300/70 hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* File Extensions */}
            <div className="pt-3 border-t border-slate-800/80 space-y-2.5">
              <div className="text-xs font-semibold text-slate-300">扫描文件后缀</div>
              <div className="grid grid-cols-3 gap-2">
                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800 hover:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={extDem}
                    onChange={(e) => setExtDem(e.target.checked)}
                    className="accent-amber-500 w-4 h-4 rounded shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-mono-num font-bold text-slate-100">.dem</div>
                    <div className="text-[10px] text-slate-500 truncate">官方标准</div>
                  </div>
                </label>

                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800 hover:border-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={extDemo}
                    onChange={(e) => setExtDemo(e.target.checked)}
                    className="accent-amber-500 w-4 h-4 rounded shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-mono-num font-bold text-slate-100">.demo</div>
                    <div className="text-[10px] text-slate-500 truncate">自定义后缀</div>
                  </div>
                </label>

                <label
                  title="自动极速检测 .zip 压缩包内是否包含 CS2 Demo（完美世界竞技平台默认格式），无需全盘解压"
                  className="flex items-center gap-2 p-2.5 rounded-lg bg-[#0b0e14] border border-amber-500/30 hover:border-amber-500/55 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={extZip}
                    onChange={(e) => setExtZip(e.target.checked)}
                    className="accent-amber-500 w-4 h-4 rounded shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-mono-num font-bold text-amber-300">.zip</div>
                    <div className="text-[10px] text-slate-400 truncate">完美/平台包</div>
                  </div>
                </label>
              </div>

              {/* Skip System Dirs Toggle */}
              <label className="flex items-center justify-between p-2.5 rounded-lg bg-[#0b0e14] border border-slate-800 cursor-pointer">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-200">跳过系统目录</div>
                    <div className="text-[10px] text-slate-500">
                      跳过 Windows/ProgramData，但保留完美平台 Wmpvp 等目录
                    </div>
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={skipSystemDirs}
                  onChange={(e) => setSkipSystemDirs(e.target.checked)}
                  className="accent-amber-500 w-4 h-4"
                />
              </label>
            </div>
          </div>

          {/* Primary Scan Action */}
          <div className="pt-3 border-t border-slate-800/80 space-y-2">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>已选扫描目标</span>
              <span className="font-mono-num font-bold text-amber-400">
                {selectedPaths.length} 个路径
              </span>
            </div>

            {isScanning ? (
              <button
                onClick={onCancelScan}
                className="w-full py-3 rounded-xl bg-red-500/20 hover:bg-red-500/30 border border-red-500/50 text-red-200 font-bold text-sm flex items-center justify-center gap-2 transition-all cursor-pointer"
              >
                <Square className="w-4 h-4 fill-current" />
                <span>取消当前扫描</span>
              </button>
            ) : (
              <button
                onClick={handleLaunchScan}
                disabled={selectedPaths.length === 0}
                className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-[#0b0e14] font-black text-sm flex items-center justify-center gap-2 shadow-[0_0_24px_rgba(245,158,11,0.3)] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Play className="w-4 h-4 fill-current" />
                <span>开始扫描 CS2 Demo</span>
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
};
