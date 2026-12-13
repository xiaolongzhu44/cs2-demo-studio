export type NavTab = 'scanner' | 'library' | 'highlights' | 'radar' | 'review' | 'tside' | 'clips';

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

// ------------------------------------------------------------------
// T-Side Role & Lurker / Tumor Analysis (T 侧自由人分析)
// ------------------------------------------------------------------

export type TSideRoleKey = 'entry' | 'trade' | 'support' | 'lurker' | 'flex';

export type TSideVerdictLevel =
  | 'pack_player'
  | 'elite_lurker'
  | 'solid_lurker'
  | 'disconnected'
  | 'tumor';

export interface TSideTumorAlert {
  steamid: string;
  name: string;
  half: number;
  tumor_index: number;
  verdict: string;
  reason: string;
}

export interface TSideTeamSummary {
  primary_lurkers: string[];
  lurk_rounds_total: number;
  lurk_team_win_rate: number;
  non_lurk_team_win_rate: number;
  tumor_alert_players: TSideTumorAlert[];
  headline: string;
  team_suggestions: string[];
}

export interface TSideRoleCounts {
  entry: number;
  trade: number;
  support: number;
  lurker: number;
  flex: number;
}

export interface TSidePlayerMetrics {
  ct_pinned_avg: number;
  flank_cutoff_kills: number;
  impact_kills: number;
  exit_garbage_kills: number;
  solo_early_deaths: number;
  pack_wiped_still_far_count: number;
  avg_sync_lag_sec: number | null;
  pack_first_contact_help_pct: number;
  late_clutch_attempts: number;
  late_clutch_wins: number;
  utility_for_pack: number;
}

export interface TSidePlayerSummary {
  steamid: string;
  name: string;
  half: number;
  half_label: string;
  t_rounds: number;
  primary_role: TSideRoleKey | string;
  primary_role_label: string;
  role_counts: TSideRoleCounts;
  lurk_rounds: number;
  lurk_rate_pct: number;
  avg_dist_to_pack_m: number;
  solo_time_pct: number;
  lurk_round_win_rate: number;
  non_lurk_round_win_rate: number;
  win_rate_delta: number;
  pack_impact_score: number;
  win_impact_score: number;
  lurk_value_score: number;
  tumor_index: number;
  verdict_level: TSideVerdictLevel | string;
  verdict_label: string;
  metrics: TSidePlayerMetrics;
  pack_effect_summary: string;
  win_effect_summary: string;
  tumor_diagnosis: string;
  suggestions: string[];
  highlight_lurk_rounds: number[];
  problem_lurk_rounds: number[];
}

export interface TSidePackCentroidPoint {
  tick: number;
  x: number;
  y: number;
}

export interface TSidePlayerPathPoint {
  tick: number;
  x: number;
  y: number;
  solo: boolean;
}

export interface TSideRoundLurkDetail {
  ct_pinned_count: number;
  flank_kills: number;
  impact_kills: number;
  exit_garbage_kills: number;
  sync_lag_sec: number | null;
  pack_wiped_while_far: boolean;
  solo_early_death: boolean;
  pack_impact_score: number;
  win_impact_score: number;
  tumor_index: number;
  round_tag: string;
  pack_effect: string;
  diagnosis: string;
}

export interface TSideRoundPlayerRole {
  steamid: string;
  name: string;
  role: TSideRoleKey | string;
  role_label: string;
  zone: string;
  survived: boolean;
  kills: number;
  deaths: number;
  damage: number;
  avg_dist_to_pack_m: number;
  max_dist_to_pack_m: number;
  solo_time_pct: number;
  is_lurker: boolean;
  path: TSidePlayerPathPoint[];
  lurk_detail: TSideRoundLurkDetail | null;
}

export interface TSideRound {
  round_num: number;
  half: number;
  half_label: string;
  winner: string;
  t_won: boolean;
  start_tick: number;
  freeze_end_tick: number;
  end_tick: number;
  pack_execute_tick: number | null;
  pack_zone: string;
  pack_size: number;
  has_lurker: boolean;
  lurker_names: string[];
  round_verdict: string;
  bounds: ReplayBounds;
  pack_centroid_path: TSidePackCentroidPoint[];
  player_roles: TSideRoundPlayerRole[];
  round_summary: string;
}

export interface TSideAnalysisResponse {
  demo_id: number;
  demo_filename: string;
  demo_path: string;
  map_name: string;
  tickrate: number;
  t_rounds_count: number;
  t_wins_count: number;
  t_win_rate: number;
  team_summary: TSideTeamSummary;
  players: TSidePlayerSummary[];
  rounds: TSideRound[];
}
