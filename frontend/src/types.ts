export type NavTab = 'scanner' | 'library' | 'highlights' | 'radar' | 'clips';

export interface HealthResponse {
  ok: boolean;
  version?: string;
  demoparser2_available?: boolean;
  cs2_path?: string | null;
}

export interface DriveInfo {
  path: string;
  label: string;
  free_gb: number;
  total_gb: number;
}

export interface SuggestedPath {
  label: string;
  path: string;
  exists: boolean;
}

export interface DrivesResponse {
  drives: DriveInfo[];
  suggested_paths: SuggestedPath[];
}

export interface ScanStartPayload {
  paths: string[];
  extensions: string[];
  skip_system_dirs: boolean;
}

export interface ScanStatus {
  job_id: string;
  status: 'pending' | 'running' | 'completed' | 'done' | 'cancelled' | 'canceled' | 'error' | 'failed';
  scanned_dirs: number;
  found_count: number;
  current_path: string;
  error?: string | null;
}

export interface DemoSummary {
  id: number;
  path: string;
  filename: string;
  ext: string;
  size_bytes: number;
  mtime: number | string;
  engine: string;
  map_name: string;
  server_name: string;
  client_name: string;
  duration_sec: number;
  tickrate: number;
  total_ticks: number;
  parsed: boolean;
  highlight_count: number;
  players_count: number;
  score_ct: number;
  score_t: number;
  parse_error?: string | null;
}

export interface PlayerStats {
  steamid: string;
  name: string;
  team: string; // 'CT' | 'T' | number-like
  kills: number;
  deaths: number;
  assists: number;
  hs_kills: number;
  hs_pct: number;
  adr: number;
  multi_3k: number;
  multi_4k: number;
  multi_5k: number;
  clutches: number;
}

export interface RoundInfo {
  round_num: number;
  start_tick: number;
  freeze_end_tick: number;
  end_tick: number;
  winner: string; // 'CT' | 'T' | ''
  reason: string;
  ct_score: number;
  t_score: number;
  kills_count: number;
}

export interface KillEvent {
  tick: number;
  attacker: string;
  victim: string;
  weapon: string;
  headshot: boolean;
  wallbang: boolean;
  thrusmoke: boolean;
  noscope: boolean;
  blind: boolean;
  airshot: boolean;
  attacker_team?: string;
  victim_team?: string;
  attacker_x?: number;
  attacker_y?: number;
  victim_x?: number;
  victim_y?: number;
}

export interface HighlightClip {
  id: number;
  demo_id: number;
  demo_filename: string;
  demo_path: string;
  map_name: string;
  round_num: number;
  player_steamid: string;
  player_name: string;
  title: string;
  category: string;
  tags: string[];
  weapons: string[];
  kill_count: number;
  hs_count: number;
  score: number;
  start_tick: number;
  end_tick: number;
  first_kill_tick: number;
  last_kill_tick: number;
  duration_sec: number;
  kills: KillEvent[];
}

export interface DemoDetailResponse {
  demo: DemoSummary;
  players: PlayerStats[];
  rounds: RoundInfo[];
  highlights: HighlightClip[];
}

export interface ReplayPlayerFrame {
  name: string;
  steamid: string;
  team: string;
  x: number;
  y: number;
  yaw: number;
  hp: number;
  alive: boolean;
  weapon: string;
  has_c4: boolean;
}

export interface ReplayFrame {
  tick: number;
  players: ReplayPlayerFrame[];
}

export interface ReplayBounds {
  min_x: number;
  max_x: number;
  min_y: number;
  max_y: number;
}

export interface ReplayResponse {
  map_name: string;
  tickrate: number;
  bounds: ReplayBounds;
  frames: ReplayFrame[];
  kills: KillEvent[];
}

export interface QueuedClip extends HighlightClip {
  clip_id: number;
  order_index: number;
  pre_roll_sec: number;
  post_roll_sec: number;
  note: string;
  custom_start_tick?: number | null;
  custom_end_tick?: number | null;
}

export interface ExportCfgPayload {
  clip_ids: number[];
  hide_hud: boolean;
  xray: boolean;
  hlae_mode: boolean;
  fps: number;
}

export interface ExportCfgResponse {
  filename: string;
  content: string;
  saved_path?: string | null;
}

export interface ExportEdlPayload {
  clip_ids: number[];
  format: 'edl' | 'csv' | 'json';
}

export interface ExportEdlResponse {
  filename: string;
  content: string;
}

export interface LaunchCs2Response {
  ok: boolean;
  command: string;
  message?: string;
}

export interface RadarTarget {
  demoId: number;
  demoFilename: string;
  demoPath: string;
  mapName: string;
  startTick: number;
  endTick: number;
  tickrate?: number;
  focusPlayer?: string;
  title?: string;
  roundNum?: number;
  highlight?: HighlightClip;
}

export interface ToastItem {
  id: string;
  type: 'success' | 'error' | 'info' | 'warning';
  title: string;
  description?: string;
}
