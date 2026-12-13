import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api';
import type {
  DemoSummary,
  HealthResponse,
  HighlightClip,
  NavTab,
  QueuedClip,
  RadarTarget,
  ReviewTarget,
  ScanStartPayload,
  ScanStatus,
  ToastItem,
} from './types';
import { Sidebar } from './components/Sidebar';
import { TopBar } from './components/TopBar';
import { ToastContainer } from './components/ToastContainer';
import { ExportModal } from './components/ExportModal';
import { ScannerView } from './views/ScannerView';
import { DemoLibraryView } from './views/DemoLibraryView';
import { HighlightsHubView } from './views/HighlightsHubView';
import { RadarPreviewView } from './views/RadarPreviewView';
import { MatchReviewView } from './views/MatchReviewView';
import { TSideAnalysisView } from './views/TSideAnalysisView';
import { ClipQueueView } from './views/ClipQueueView';

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<NavTab>('scanner');
  const [health, setHealth] = useState<HealthResponse | null>(null);

  const [demos, setDemos] = useState<DemoSummary[]>([]);
  const [highlights, setHighlights] = useState<HighlightClip[]>([]);
  const [clips, setClips] = useState<QueuedClip[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const [scanJobId, setScanJobId] = useState<string | null>(null);
  const [scanStatus, setScanStatus] = useState<ScanStatus | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [radarTarget, setRadarTarget] = useState<RadarTarget | null>(null);
  const [reviewTarget, setReviewTarget] = useState<ReviewTarget | null>(null);
  const [tSideDemoId, setTSideDemoId] = useState<number | null>(null);
  const [initialPlayerFilter, setInitialPlayerFilter] = useState('');
  const [exportOpen, setExportOpen] = useState(false);

  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback(
    (type: ToastItem['type'], title: string, description?: string) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, type, title, description }]);
      window.setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, 4200);
    },
    [],
  );

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const refreshHealth = useCallback(async () => {
    try {
      const h = await api.health();
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoadingData(true);
    try {
      const [demoList, hlList, clipList] = await Promise.all([
        api.getDemos().catch(() => [] as DemoSummary[]),
        api.getHighlights().catch(() => [] as HighlightClip[]),
        api.getClips().catch(() => [] as QueuedClip[]),
      ]);
      setDemos(demoList);
      setHighlights(hlList);
      setClips(clipList);
    } finally {
      setLoadingData(false);
    }
  }, []);

  const refreshClipsOnly = useCallback(async () => {
    try {
      const clipList = await api.getClips();
      setClips(clipList);
    } catch (err) {
      pushToast('error', '刷新集锦清单失败', err instanceof Error ? err.message : String(err));
    }
  }, [pushToast]);

  // Initial load
  useEffect(() => {
    refreshHealth();
    refreshAll().then(() => {
      // Nothing forced; stay on scanner if empty or user can switch
    });
  }, [refreshHealth, refreshAll]);

  // Poll active scan job
  useEffect(() => {
    if (!scanJobId) return;

    const poll = async () => {
      try {
        const status = await api.getScanStatus(scanJobId);
        setScanStatus(status);
        const active = status.status === 'running' || status.status === 'pending';
        if (!active) {
          if (pollTimerRef.current) {
            window.clearInterval(pollTimerRef.current);
            pollTimerRef.current = null;
          }
          setScanJobId(null);
          await refreshAll();
          if (status.status === 'completed' || status.status === 'done') {
            pushToast(
              'success',
              '硬盘扫描完成',
              `共扫描 ${status.scanned_dirs} 个目录，发现 ${status.found_count} 个 Demo 文件`,
            );
          } else if (status.status === 'error' || status.status === 'failed') {
            pushToast('error', '硬盘扫描出错', status.error || '未知错误');
          }
        }
      } catch (err) {
        if (pollTimerRef.current) {
          window.clearInterval(pollTimerRef.current);
          pollTimerRef.current = null;
        }
        setScanJobId(null);
        pushToast('error', '读取扫描进度失败', err instanceof Error ? err.message : String(err));
      }
    };

    poll();
    pollTimerRef.current = window.setInterval(poll, 750);
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [scanJobId, refreshAll, pushToast]);

  const handleStartScan = async (payload: ScanStartPayload) => {
    try {
      const res = await api.startScan(payload);
      setScanStatus({
        job_id: res.job_id,
        status: 'running',
        scanned_dirs: 0,
        found_count: 0,
        current_path: payload.paths[0] || '',
      });
      setScanJobId(res.job_id);
      pushToast('info', '已启动全盘检索任务', `目标路径: ${payload.paths.length} 个`);
    } catch (err) {
      pushToast('error', '启动扫描失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleCancelScan = async () => {
    const id = scanJobId || scanStatus?.job_id;
    if (!id) return;
    try {
      await api.cancelScan(id);
      pushToast('warning', '已发送停止扫描请求');
    } catch (err) {
      pushToast('error', '取消扫描失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddHighlightToQueue = async (highlight: HighlightClip) => {
    try {
      await api.addClip({
        highlight_id: highlight.id,
        pre_roll_sec: 3,
        post_roll_sec: 2,
        note: '',
      });
      await refreshClipsOnly();
      pushToast('success', '已加入集锦清单', `${highlight.player_name} · ${highlight.title}`);
    } catch (err) {
      pushToast('error', '加入清单失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveCustomClipToQueue = async (payload: {
    highlight_id?: number;
    demo_id?: number;
    demo_filename?: string;
    demo_path?: string;
    map_name?: string;
    round_num?: number;
    player_name?: string;
    title?: string;
    start_tick?: number;
    end_tick?: number;
    pre_roll_sec: number;
    post_roll_sec: number;
    note?: string;
    custom_start_tick?: number;
    custom_end_tick?: number;
  }) => {
    try {
      await api.addClip(payload);
      await refreshClipsOnly();
      pushToast('success', '已保存定制剪辑窗口到集锦清单');
    } catch (err) {
      pushToast('error', '保存片段失败', err instanceof Error ? err.message : String(err));
    }
  };

  const handleOpenRadar = (target: RadarTarget) => {
    setRadarTarget(target);
    setActiveTab('radar');
  };

  const handleOpenReview = (target: ReviewTarget) => {
    setReviewTarget(target);
    setActiveTab('review');
  };

  const handleOpenTSide = (demoId: number) => {
    setTSideDemoId(demoId);
    setActiveTab('tside');
  };

  const handleFilterPlayerHighlights = (playerName: string) => {
    setInitialPlayerFilter(playerName);
    setActiveTab('highlights');
  };

  const queuedHighlightIds = useMemo(
    () => new Set(clips.map((c) => c.id)),
    [clips],
  );

  const parsedDemoCount = useMemo(
    () => demos.filter((d) => d.parsed).length,
    [demos],
  );

  const isScanning =
    scanStatus?.status === 'running' || scanStatus?.status === 'pending';

  return (
    <div className="h-screen w-screen overflow-hidden flex bg-[#0b0e14] text-slate-100">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        demoCount={demos.length}
        highlightCount={highlights.length}
        clipCount={clips.length}
        isScanning={isScanning}
        health={health}
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        <TopBar
          activeTab={activeTab}
          demoCount={demos.length}
          parsedDemoCount={parsedDemoCount}
          highlightCount={highlights.length}
          clipCount={clips.length}
          scanStatus={scanStatus}
          onRefreshAll={async () => {
            await Promise.all([refreshHealth(), refreshAll()]);
            pushToast('info', '数据已同步刷新');
          }}
          isRefreshing={loadingData}
          onOpenExport={() => setExportOpen(true)}
          onJumpToScanner={() => setActiveTab('scanner')}
        />

        <main className="flex-1 min-h-0 overflow-y-auto bg-tactical-grid">
          {activeTab === 'scanner' && (
            <ScannerView
              scanStatus={scanStatus}
              onStartScan={handleStartScan}
              onCancelScan={handleCancelScan}
              onGoToLibrary={() => setActiveTab('library')}
              onToast={pushToast}
            />
          )}

          {activeTab === 'library' && (
            <DemoLibraryView
              demos={demos}
              loading={loadingData}
              queuedHighlightIds={queuedHighlightIds}
              onRefresh={refreshAll}
              onGoToScanner={() => setActiveTab('scanner')}
              onOpenRadar={handleOpenRadar}
              onOpenReview={handleOpenReview}
              onOpenTSide={handleOpenTSide}
              onAddClip={handleAddHighlightToQueue}
              onFilterPlayerHighlights={handleFilterPlayerHighlights}
              onToast={pushToast}
            />
          )}

          {activeTab === 'highlights' && (
            <HighlightsHubView
              highlights={highlights}
              loading={loadingData}
              initialPlayerFilter={initialPlayerFilter}
              onClearInitialPlayerFilter={() => setInitialPlayerFilter('')}
              queuedHighlightIds={queuedHighlightIds}
              onOpenRadar={handleOpenRadar}
              onAddClip={handleAddHighlightToQueue}
              onGoToLibrary={() => setActiveTab('library')}
              onToast={pushToast}
            />
          )}

          {activeTab === 'radar' && (
            <RadarPreviewView
              target={radarTarget}
              highlights={highlights}
              queuedHighlightIds={queuedHighlightIds}
              onSelectTarget={setRadarTarget}
              onSaveClipToQueue={handleSaveCustomClipToQueue}
              onToast={pushToast}
            />
          )}

          {activeTab === 'review' && (
            <MatchReviewView
              demos={demos}
              target={reviewTarget}
              onSelectTarget={setReviewTarget}
              onOpenRadar={handleOpenRadar}
              onGoToLibrary={() => setActiveTab('library')}
              onToast={pushToast}
            />
          )}

          {activeTab === 'tside' && (
            <TSideAnalysisView
              demos={demos}
              demoId={tSideDemoId}
              onSelectDemoId={setTSideDemoId}
              onOpenRadar={handleOpenRadar}
              onGoToLibrary={() => setActiveTab('library')}
              onToast={pushToast}
            />
          )}

          {activeTab === 'clips' && (
            <ClipQueueView
              clips={clips}
              loading={loadingData}
              onRefreshClips={refreshClipsOnly}
              onOpenRadar={handleOpenRadar}
              onOpenExport={() => setExportOpen(true)}
              onGoToHighlights={() => setActiveTab('highlights')}
              onToast={pushToast}
            />
          )}
        </main>
      </div>

      <ExportModal
        open={exportOpen}
        onClose={() => setExportOpen(false)}
        clips={clips}
        onToast={pushToast}
      />

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
};

export default App;
