export type NavTab = 'scanner' | 'library' | 'highlights' | 'radar' | 'review' | 'clips';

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

// ------------------------------------------------------------------
// Match Review & Coaching (复盘功能)
// ------------------------------------------------------------------

export interface ReviewPlayerOption {
  steamid: string;
  name: string;
  team: string;
  kills: number;
  deaths: number;
}

export interface ReviewSelectedPlayer {
  steamid: string;
  name: string;
  team: string;
}

export interface ReviewDimensionScores {
  positioning: number;
  routing: number;
  movement: number;
  shooting: number;
  counter_strafe: number;
}

export interface ReviewStats {
  rounds_played: number;
  survival_rate: number;
  opening_duels: number;
  opening_wins: number;
  early_deaths: number;
  untraded_deaths: number;
  total_distance_m: number;
  walk_pct: number;
  run_pct: number;
  crouch_pct: number;
  air_pct: number;
  idle_pct: number;
  total_shots: number;
  precision_first_shots: number;
  hit_rate_pct: number;
  hs_rate_pct: number;
  avg_shots_per_kill: number;
  counter_strafe_good_pct: number;
  counter_strafe_perfect_pct: number;
  avg_first_shot_speed: number;
  moving_fire_count: number;
  crouch_spray_pct: number;
  flashed_shots: number;
  avg_settle_ms: number;
}

export interface ReviewSuggestion {
  id: string;
  dimension: string;
  priority: 'high' | 'medium' | 'low' | string;
  title: string;
  evidence: string;
  advice: string;
  drill: string;
  rounds: number[];
}

export interface ReviewSummary {
  overall_score: number;
  grade: string;
  scores: ReviewDimensionScores;
  stats: ReviewStats;
  strengths: string[];
  weaknesses: string[];
  suggestions: ReviewSuggestion[];
}

export interface ReviewPositioning {
  score: number;
  primary_zone: string;
  early_death: boolean;
  untraded_death: boolean;
  nearest_teammate_dist_m: number | null;
  exposure_label: string;
  first_contact_sec: number | null;
  summary: string;
}

export interface ReviewPathPoint {
  tick: number;
  x: number;
  y: number;
  yaw: number;
  speed: number;
  mode: 'run' | 'walk' | 'crouch' | 'air' | 'idle' | string;
}

export interface ReviewRouteEvent {
  tick: number;
  x: number;
  y: number;
  type: 'kill' | 'death' | 'bad_strafe' | 'first_contact' | string;
  label: string;
  quality?: string;
}

export interface ReviewRouting {
  score: number;
  distance_m: number;
  idle_sec: number;
  backtrack_ratio: number;
  bounds: ReplayBounds;
  path: ReviewPathPoint[];
  events: ReviewRouteEvent[];
  summary: string;
}

export interface ReviewMovement {
  score: number;
  walk_pct: number;
  run_pct: number;
  crouch_pct: number;
  air_pct: number;
  idle_pct: number;
  avg_speed: number;
  max_speed: number;
  summary: string;
}

export interface ReviewShooting {
  score: number;
  shots: number;
  hits: number;
  hit_rate_pct: number;
  hs_kills: number;
  bursts: number;
  tap_burst_spray: {
    tap: number;
    burst: number;
    spray: number;
  };
  flashed_shots: number;
  air_shots: number;
  summary: string;
}

export interface ReviewShotDetail {
  tick: number;
  time_sec: number;
  weapon: string;
  speed: number;
  threshold: number;
  rating: 'perfect' | 'good' | 'bad' | string;
  crouched: boolean;
  airborne: boolean;
  settle_ms: number | null;
  hit: boolean;
  kill: boolean;
}

export interface ReviewCounterStrafe {
  score: number;
  precision_first_shots: number;
  perfect_count: number;
  good_count: number;
  bad_count: number;
  good_pct: number;
  avg_first_shot_speed: number;
  avg_settle_ms: number;
  crouch_shot_count: number;
  shots_detail: ReviewShotDetail[];
  summary: string;
}

export interface ReviewRound {
  round_num: number;
  side: string;
  winner: string;
  survived: boolean;
  start_tick: number;
  freeze_end_tick: number;
  end_tick: number;
  death_tick: number | null;
  alive_sec: number;
  kills: number;
  damage: number;
  round_score: number;
  positioning: ReviewPositioning;
  routing: ReviewRouting;
  movement: ReviewMovement;
  shooting: ReviewShooting;
  counter_strafe: ReviewCounterStrafe;
  issues: string[];
  suggestions: string[];
}

export interface MatchReviewResponse {
  demo_id: number;
  demo_filename: string;
  demo_path: string;
  map_name: string;
  tickrate: number;
  players: ReviewPlayerOption[];
  selected_player: ReviewSelectedPlayer;
  summary: ReviewSummary;
  rounds: ReviewRound[];
}

export interface ReviewTarget {
  demoId: number;
  steamid?: string;
}
