import type {
  DemoDetailResponse,
  DemoSummary,
  DrivesResponse,
  ExportCfgPayload,
  ExportCfgResponse,
  ExportEdlPayload,
  ExportEdlResponse,
  HealthResponse,
  HighlightClip,
  LaunchCs2Response,
  MatchReviewResponse,
  QueuedClip,
  ReplayResponse,
  ScanStartPayload,
  ScanStatus,
  TSideAnalysisResponse,
} from './types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers || {}),
    },
    ...options,
  });

  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      detail = data.detail || data.error || data.message || detail;
    } catch {
      const text = await res.text().catch(() => '');
      if (text) detail = text.slice(0, 200);
    }
    throw new Error(detail);
  }

  return res.json() as Promise<T>;
}

export const api = {
  health(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health');
  },

  getDrives(): Promise<DrivesResponse> {
    return request<DrivesResponse>('/api/drives');
  },

  startScan(payload: ScanStartPayload): Promise<{ job_id: string }> {
    return request<{ job_id: string }>('/api/scan/start', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getScanStatus(jobId: string): Promise<ScanStatus> {
    return request<ScanStatus>(`/api/scan/status/${encodeURIComponent(jobId)}`);
  },

  cancelScan(jobId: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/scan/cancel/${encodeURIComponent(jobId)}`, {
      method: 'POST',
    });
  },

  async getDemos(params?: {
    q?: string;
    map?: string;
    ext?: string;
    only_parsed?: boolean;
  }): Promise<DemoSummary[]> {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.map) sp.set('map', params.map);
    if (params?.ext) sp.set('ext', params.ext);
    if (params?.only_parsed) sp.set('only_parsed', 'true');
    const qs = sp.toString();
    const res = await request<{ demos: DemoSummary[] } | DemoSummary[]>(
      `/api/demos${qs ? `?${qs}` : ''}`,
    );
    return Array.isArray(res) ? res : res.demos || [];
  },

  deleteDemo(demoId: number): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/demos/${demoId}`, {
      method: 'DELETE',
    });
  },

  parseDemo(demoId: number, force = false): Promise<DemoDetailResponse> {
    return request<DemoDetailResponse>(
      `/api/demos/${demoId}/parse${force ? '?force=true' : ''}`,
      {
        method: 'POST',
      },
    );
  },

  getDemoDetail(demoId: number): Promise<DemoDetailResponse> {
    return request<DemoDetailResponse>(`/api/demos/${demoId}`);
  },

  async getHighlights(params?: {
    player?: string;
    category?: string;
    map?: string;
    min_score?: number;
    weapon?: string;
    demo_id?: number;
  }): Promise<HighlightClip[]> {
    const sp = new URLSearchParams();
    if (params?.player) sp.set('player', params.player);
    if (params?.category) sp.set('category', params.category);
    if (params?.map) sp.set('map', params.map);
    if (params?.min_score && params.min_score > 0) sp.set('min_score', String(params.min_score));
    if (params?.weapon) sp.set('weapon', params.weapon);
    if (params?.demo_id) sp.set('demo_id', String(params.demo_id));
    const qs = sp.toString();
    const res = await request<{ highlights: HighlightClip[] } | HighlightClip[]>(
      `/api/highlights${qs ? `?${qs}` : ''}`,
    );
    return Array.isArray(res) ? res : res.highlights || [];
  },

  getReplay(
    demoId: number,
    startTick: number,
    endTick: number,
    step = 8,
  ): Promise<ReplayResponse> {
    const sp = new URLSearchParams({
      start_tick: String(Math.max(0, Math.floor(startTick))),
      end_tick: String(Math.max(0, Math.floor(endTick))),
      step: String(step),
    });
    return request<ReplayResponse>(`/api/demos/${demoId}/replay?${sp.toString()}`);
  },

  async getClips(): Promise<QueuedClip[]> {
    const res = await request<{ clips: QueuedClip[] } | QueuedClip[]>('/api/clips');
    return Array.isArray(res) ? res : res.clips || [];
  },

  addClip(payload: {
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
    pre_roll_sec?: number;
    post_roll_sec?: number;
    note?: string;
    custom_start_tick?: number;
    custom_end_tick?: number;
  }): Promise<QueuedClip | { clip: QueuedClip }> {
    return request('/api/clips', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  updateClip(
    clipId: number,
    payload: {
      pre_roll_sec?: number;
      post_roll_sec?: number;
      note?: string;
      custom_start_tick?: number;
      custom_end_tick?: number;
    },
  ): Promise<QueuedClip | { ok: boolean }> {
    return request(`/api/clips/${clipId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  deleteClip(clipId: number): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>(`/api/clips/${clipId}`, {
      method: 'DELETE',
    });
  },

  reorderClips(clipIds: number[]): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/clips/reorder', {
      method: 'POST',
      body: JSON.stringify({ clip_ids: clipIds }),
    });
  },

  exportCfg(payload: ExportCfgPayload): Promise<ExportCfgResponse> {
    return request<ExportCfgResponse>('/api/export/cfg', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  exportEdl(payload: ExportEdlPayload): Promise<ExportEdlResponse> {
    return request<ExportEdlResponse>('/api/export/edl', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  openFolder(path: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>('/api/system/open-folder', {
      method: 'POST',
      body: JSON.stringify({ path }),
    });
  },

  pickFolder(): Promise<{ path: string | null }> {
    return request<{ path: string | null }>('/api/system/pick-folder', {
      method: 'POST',
    });
  },

  launchCs2(payload: {
    demo_path: string;
    start_tick: number;
    player_name?: string;
  }): Promise<LaunchCs2Response> {
    return request<LaunchCs2Response>('/api/system/launch-cs2', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  getMatchReview(
    demoId: number,
    steamid?: string,
    force = false,
  ): Promise<MatchReviewResponse> {
    const sp = new URLSearchParams();
    if (steamid) sp.set('steamid', steamid);
    if (force) sp.set('force', 'true');
    const qs = sp.toString();
    return request<MatchReviewResponse>(
      `/api/demos/${demoId}/review${qs ? `?${qs}` : ''}`,
    );
  },

  exportReviewReport(
    demoId: number,
    steamid?: string,
  ): Promise<{ filename: string; content: string }> {
    return request<{ filename: string; content: string }>(
      `/api/demos/${demoId}/review/export`,
      {
        method: 'POST',
        body: JSON.stringify({ steamid: steamid || null }),
      },
    );
  },

  getTSideAnalysis(
    demoId: number,
    force = false,
  ): Promise<TSideAnalysisResponse> {
    const qs = force ? '?force=true' : '';
    return request<TSideAnalysisResponse>(
      `/api/demos/${demoId}/t-side-analysis${qs}`,
    );
  },

  exportTSideReport(
    demoId: number,
  ): Promise<{ filename: string; content: string }> {
    return request<{ filename: string; content: string }>(
      `/api/demos/${demoId}/t-side-analysis/export`,
      {
        method: 'POST',
      },
    );
  },
};
