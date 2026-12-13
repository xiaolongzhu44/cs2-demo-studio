"""Pydantic data models matching the CS2 Demo Studio API contract."""

from __future__ import annotations

from typing import List, Optional, Union
from pydantic import BaseModel, Field


class HealthResponse(BaseModel):
    ok: bool = True
    version: str = "1.0.0"
    demoparser2_available: bool = False
    cs2_path: Optional[str] = None


class DriveInfo(BaseModel):
    path: str
    label: str
    free_gb: float
    total_gb: float


class SuggestedPath(BaseModel):
    label: str
    path: str
    exists: bool


class DrivesResponse(BaseModel):
    drives: List[DriveInfo]
    suggested_paths: List[SuggestedPath]


class ScanStartRequest(BaseModel):
    paths: List[str] = Field(default_factory=list)
    extensions: List[str] = Field(default_factory=lambda: [".dem", ".demo", ".zip"])
    skip_system_dirs: bool = True


class ScanStartResponse(BaseModel):
    job_id: str


class ScanStatusResponse(BaseModel):
    job_id: str
    status: str  # pending | running | completed | cancelled | error
    scanned_dirs: int = 0
    found_count: int = 0
    current_path: str = ""
    error: Optional[str] = None


class DemoSummary(BaseModel):
    id: int
    path: str
    filename: str
    ext: str
    size_bytes: int = 0
    mtime: float = 0.0
    engine: str = "unknown"  # source2 | source1 | unknown
    map_name: str = ""
    server_name: str = ""
    client_name: str = ""
    duration_sec: float = 0.0
    tickrate: int = 64
    total_ticks: int = 0
    parsed: bool = False
    highlight_count: int = 0
    players_count: int = 0
    score_ct: int = 0
    score_t: int = 0
    parse_error: Optional[str] = None


class PlayerStats(BaseModel):
    steamid: str = ""
    name: str
    team: str = ""  # CT | T | ""
    kills: int = 0
    deaths: int = 0
    assists: int = 0
    hs_kills: int = 0
    hs_pct: float = 0.0
    adr: float = 0.0
    multi_3k: int = 0
    multi_4k: int = 0
    multi_5k: int = 0
    clutches: int = 0


class RoundInfo(BaseModel):
    round_num: int
    start_tick: int = 0
    freeze_end_tick: int = 0
    end_tick: int = 0
    winner: str = ""  # CT | T | ""
    reason: str = ""
    ct_score: int = 0
    t_score: int = 0
    kills_count: int = 0


class KillEvent(BaseModel):
    tick: int
    attacker: str = ""
    victim: str = ""
    weapon: str = ""
    headshot: bool = False
    wallbang: bool = False
    thrusmoke: bool = False
    noscope: bool = False
    blind: bool = False
    airshot: bool = False
    attacker_team: str = ""
    victim_team: str = ""


class HighlightClip(BaseModel):
    id: int
    demo_id: int
    demo_filename: str = ""
    demo_path: str = ""
    map_name: str = ""
    round_num: int = 0
    player_steamid: str = ""
    player_name: str = ""
    title: str = ""
    category: str = "STYLE"  # 5K | 4K | 3K | CLUTCH | STYLE
    tags: List[str] = Field(default_factory=list)
    weapons: List[str] = Field(default_factory=list)
    kill_count: int = 0
    hs_count: int = 0
    score: int = 0
    start_tick: int = 0
    end_tick: int = 0
    first_kill_tick: int = 0
    last_kill_tick: int = 0
    duration_sec: float = 0.0
    kills: List[KillEvent] = Field(default_factory=list)


class QueuedClip(HighlightClip):
    clip_id: int
    order_index: int = 0
    pre_roll_sec: float = 4.0
    post_roll_sec: float = 2.5
    note: str = ""
    custom_start_tick: Optional[int] = None
    custom_end_tick: Optional[int] = None


class CreateClipRequest(BaseModel):
    highlight_id: Optional[Union[int, str]] = None
    demo_id: Optional[Union[int, str]] = None
    demo_filename: Optional[str] = None
    demo_path: Optional[str] = None
    map_name: Optional[str] = None
    round_num: int = 0
    player_steamid: str = ""
    player_name: str = ""
    title: Optional[str] = None
    category: str = "STYLE"
    tags: List[str] = Field(default_factory=list)
    weapons: List[str] = Field(default_factory=list)
    kill_count: int = 0
    hs_count: int = 0
    score: int = 70
    start_tick: Optional[int] = None
    end_tick: Optional[int] = None
    first_kill_tick: Optional[int] = None
    last_kill_tick: Optional[int] = None
    duration_sec: Optional[float] = None
    kills: List[KillEvent] = Field(default_factory=list)
    pre_roll_sec: float = 4.0
    post_roll_sec: float = 2.5
    note: str = ""
    custom_start_tick: Optional[int] = None
    custom_end_tick: Optional[int] = None


class UpdateClipRequest(BaseModel):
    title: Optional[str] = None
    pre_roll_sec: Optional[float] = None
    post_roll_sec: Optional[float] = None
    note: Optional[str] = None
    custom_start_tick: Optional[int] = None
    custom_end_tick: Optional[int] = None


class ReorderClipsRequest(BaseModel):
    clip_ids: List[Union[int, str]]


class ExportCfgRequest(BaseModel):
    clip_ids: List[Union[int, str]] = Field(default_factory=list)
    hide_hud: bool = True
    xray: bool = False
    hlae_mode: bool = False
    fps: int = 120


class ExportEdlRequest(BaseModel):
    clip_ids: List[Union[int, str]] = Field(default_factory=list)
    format: str = "edl"  # edl | csv | json


class OpenFolderRequest(BaseModel):
    path: str


class LaunchCs2Request(BaseModel):
    demo_path: str
    start_tick: int = 0
    player_name: str = ""


class ReplayPlayerState(BaseModel):
    name: str
    steamid: str = ""
    team: str = ""
    x: float = 0.0
    y: float = 0.0
    yaw: float = 0.0
    hp: int = 0
    alive: bool = False
    weapon: str = ""
    has_c4: bool = False


class ReplayFrame(BaseModel):
    tick: int
    players: List[ReplayPlayerState] = Field(default_factory=list)


class ReplayBounds(BaseModel):
    min_x: float
    max_x: float
    min_y: float
    max_y: float


class ReplayResponse(BaseModel):
    map_name: str = ""
    tickrate: int = 64
    bounds: ReplayBounds
    frames: List[ReplayFrame] = Field(default_factory=list)
    kills: List[KillEvent] = Field(default_factory=list)


class DemoDetailResponse(BaseModel):
    demo: DemoSummary
    players: List[PlayerStats] = Field(default_factory=list)
    rounds: List[RoundInfo] = Field(default_factory=list)
    highlights: List[HighlightClip] = Field(default_factory=list)


# ------------------------------------------------------------------
# Match Review & Coaching Models
# ------------------------------------------------------------------

class ReviewPlayerOption(BaseModel):
    steamid: str = ""
    name: str
    team: str = ""
    kills: int = 0
    deaths: int = 0


class ReviewSelectedPlayer(BaseModel):
    steamid: str = ""
    name: str
    team: str = ""


class ReviewDimensionScores(BaseModel):
    positioning: int = 0
    routing: int = 0
    movement: int = 0
    shooting: int = 0
    counter_strafe: int = 0


class ReviewSummaryStats(BaseModel):
    rounds_played: int = 0
    survival_rate: float = 0.0
    opening_duels: int = 0
    opening_wins: int = 0
    early_deaths: int = 0
    untraded_deaths: int = 0
    total_distance_m: float = 0.0
    walk_pct: float = 0.0
    run_pct: float = 0.0
    crouch_pct: float = 0.0
    air_pct: float = 0.0
    idle_pct: float = 0.0
    total_shots: int = 0
    precision_first_shots: int = 0
    hit_rate_pct: float = 0.0
    hs_rate_pct: float = 0.0
    avg_shots_per_kill: float = 0.0
    counter_strafe_good_pct: float = 0.0
    counter_strafe_perfect_pct: float = 0.0
    avg_first_shot_speed: float = 0.0
    moving_fire_count: int = 0
    crouch_spray_pct: float = 0.0
    flashed_shots: int = 0
    avg_settle_ms: float = 0.0


class ReviewSuggestion(BaseModel):
    id: str
    dimension: str
    priority: str = "medium"  # high | medium | low
    title: str
    evidence: str
    advice: str
    drill: str
    rounds: List[int] = Field(default_factory=list)


class ReviewSummary(BaseModel):
    overall_score: int = 0
    grade: str = "B"
    scores: ReviewDimensionScores
    stats: ReviewSummaryStats
    strengths: List[str] = Field(default_factory=list)
    weaknesses: List[str] = Field(default_factory=list)
    suggestions: List[ReviewSuggestion] = Field(default_factory=list)


class ReviewRoutePoint(BaseModel):
    tick: int
    x: float
    y: float
    yaw: float = 0.0
    speed: float = 0.0
    mode: str = "run"


class ReviewRouteEvent(BaseModel):
    tick: int
    x: float
    y: float
    type: str  # kill | death | bad_strafe | first_contact
    label: str
    quality: str = "info"


class ReviewRoundPositioning(BaseModel):
    score: int = 0
    primary_zone: str = ""
    early_death: bool = False
    untraded_death: bool = False
    nearest_teammate_dist_m: Optional[float] = None
    exposure_label: str = ""
    first_contact_sec: Optional[float] = None
    summary: str = ""


class ReviewRoundRouting(BaseModel):
    score: int = 0
    distance_m: float = 0.0
    idle_sec: float = 0.0
    backtrack_ratio: float = 0.0
    bounds: ReplayBounds
    path: List[ReviewRoutePoint] = Field(default_factory=list)
    events: List[ReviewRouteEvent] = Field(default_factory=list)
    summary: str = ""


class ReviewRoundMovement(BaseModel):
    score: int = 0
    walk_pct: float = 0.0
    run_pct: float = 0.0
    crouch_pct: float = 0.0
    air_pct: float = 0.0
    idle_pct: float = 0.0
    avg_speed: float = 0.0
    max_speed: float = 0.0
    summary: str = ""


class ReviewTapBurstSpray(BaseModel):
    tap: int = 0
    burst: int = 0
    spray: int = 0


class ReviewRoundShooting(BaseModel):
    score: int = 0
    shots: int = 0
    hits: int = 0
    hit_rate_pct: float = 0.0
    hs_kills: int = 0
    bursts: int = 0
    tap_burst_spray: ReviewTapBurstSpray
    flashed_shots: int = 0
    air_shots: int = 0
    summary: str = ""


class ReviewShotDetail(BaseModel):
    tick: int
    time_sec: float = 0.0
    weapon: str = ""
    speed: float = 0.0
    threshold: float = 75.0
    rating: str = "good"  # perfect | good | bad
    crouched: bool = False
    airborne: bool = False
    settle_ms: Optional[float] = None
    hit: bool = False
    kill: bool = False


class ReviewRoundCounterStrafe(BaseModel):
    score: int = 0
    precision_first_shots: int = 0
    perfect_count: int = 0
    good_count: int = 0
    bad_count: int = 0
    good_pct: float = 100.0
    avg_first_shot_speed: float = 0.0
    avg_settle_ms: float = 0.0
    crouch_shot_count: int = 0
    shots_detail: List[ReviewShotDetail] = Field(default_factory=list)
    summary: str = ""


class ReviewRoundDetail(BaseModel):
    round_num: int
    side: str = ""
    winner: str = ""
    survived: bool = True
    start_tick: int = 0
    freeze_end_tick: int = 0
    end_tick: int = 0
    death_tick: Optional[int] = None
    alive_sec: float = 0.0
    kills: int = 0
    damage: int = 0
    round_score: int = 0
    positioning: ReviewRoundPositioning
    routing: ReviewRoundRouting
    movement: ReviewRoundMovement
    shooting: ReviewRoundShooting
    counter_strafe: ReviewRoundCounterStrafe
    issues: List[str] = Field(default_factory=list)
    suggestions: List[str] = Field(default_factory=list)


class MatchReviewResponse(BaseModel):
    demo_id: int
    demo_filename: str
    demo_path: str
    map_name: str = ""
    tickrate: int = 64
    players: List[ReviewPlayerOption] = Field(default_factory=list)
    selected_player: ReviewSelectedPlayer
    summary: ReviewSummary
    rounds: List[ReviewRoundDetail] = Field(default_factory=list)


class ExportReviewRequest(BaseModel):
    steamid: Optional[str] = None


# ------------------------------------------------------------------
# T-Side Offensive Role & Lurker / Tumor Analysis Models
# ------------------------------------------------------------------

class TSideTumorAlert(BaseModel):
    steamid: str = ""
    name: str
    half: int = 1
    tumor_index: int = 0
    verdict: str = ""
    reason: str = ""


class TSideTeamSummary(BaseModel):
    primary_lurkers: List[str] = Field(default_factory=list)
    lurk_rounds_total: int = 0
    lurk_team_win_rate: Optional[float] = None
    non_lurk_team_win_rate: Optional[float] = None
    tumor_alert_players: List[TSideTumorAlert] = Field(default_factory=list)
    headline: str = ""
    team_suggestions: List[str] = Field(default_factory=list)


class TSideRoleCounts(BaseModel):
    entry: int = 0
    trade: int = 0
    support: int = 0
    lurker: int = 0
    flex: int = 0


class TSidePlayerMetrics(BaseModel):
    ct_pinned_avg: float = 0.0
    flank_cutoff_kills: int = 0
    impact_kills: int = 0
    exit_garbage_kills: int = 0
    solo_early_deaths: int = 0
    pack_wiped_still_far_count: int = 0
    avg_sync_lag_sec: Optional[float] = None
    pack_first_contact_help_pct: float = 100.0
    late_clutch_attempts: int = 0
    late_clutch_wins: int = 0
    utility_for_pack: int = 0


class TSidePlayerSummary(BaseModel):
    steamid: str = ""
    name: str
    half: int = 1
    half_label: str = "上半场 T"
    t_rounds: int = 0
    primary_role: str = "flex"
    primary_role_label: str = "默认机动"
    role_counts: TSideRoleCounts
    lurk_rounds: int = 0
    lurk_rate_pct: float = 0.0
    avg_dist_to_pack_m: float = 0.0
    solo_time_pct: float = 0.0
    lurk_round_win_rate: Optional[float] = None
    non_lurk_round_win_rate: Optional[float] = None
    win_rate_delta: Optional[float] = None
    pack_impact_score: int = 0
    win_impact_score: int = 0
    lurk_value_score: int = 0
    tumor_index: int = 0
    verdict_level: str = "pack_player"
    verdict_label: str = "主力大部队"
    metrics: TSidePlayerMetrics
    pack_effect_summary: str = ""
    win_effect_summary: str = ""
    tumor_diagnosis: str = ""
    suggestions: List[str] = Field(default_factory=list)
    highlight_lurk_rounds: List[int] = Field(default_factory=list)
    problem_lurk_rounds: List[int] = Field(default_factory=list)


class TSideCentroidPoint(BaseModel):
    tick: int
    x: float
    y: float


class TSidePlayerPathPoint(BaseModel):
    tick: int
    x: float
    y: float
    solo: bool = False


class TSideRoundLurkDetail(BaseModel):
    ct_pinned_count: int = 0
    flank_kills: int = 0
    impact_kills: int = 0
    exit_garbage_kills: int = 0
    sync_lag_sec: Optional[float] = None
    pack_wiped_while_far: bool = False
    solo_early_death: bool = False
    pack_impact_score: int = 0
    win_impact_score: int = 0
    tumor_index: int = 0
    round_tag: str = ""
    pack_effect: str = ""
    diagnosis: str = ""


class TSideRoundPlayerRole(BaseModel):
    steamid: str = ""
    name: str
    role: str = "flex"
    role_label: str = "默认机动"
    zone: str = ""
    survived: bool = True
    kills: int = 0
    deaths: int = 0
    damage: int = 0
    avg_dist_to_pack_m: float = 0.0
    max_dist_to_pack_m: float = 0.0
    solo_time_pct: float = 0.0
    is_lurker: bool = False
    path: List[TSidePlayerPathPoint] = Field(default_factory=list)
    lurk_detail: Optional[TSideRoundLurkDetail] = None


class TSideRoundDetail(BaseModel):
    round_num: int
    half: int = 1
    half_label: str = "上半场 T"
    winner: str = ""
    t_won: bool = False
    start_tick: int = 0
    freeze_end_tick: int = 0
    end_tick: int = 0
    pack_execute_tick: int = 0
    pack_zone: str = ""
    pack_size: int = 0
    has_lurker: bool = False
    lurker_names: List[str] = Field(default_factory=list)
    round_verdict: str = ""
    bounds: ReplayBounds
    pack_centroid_path: List[TSideCentroidPoint] = Field(default_factory=list)
    player_roles: List[TSideRoundPlayerRole] = Field(default_factory=list)
    round_summary: str = ""


class TSideAnalysisResponse(BaseModel):
    demo_id: int
    demo_filename: str
    demo_path: str
    map_name: str = ""
    tickrate: int = 64
    t_rounds_count: int = 0
    t_wins_count: int = 0
    t_win_rate: float = 0.0
    team_summary: TSideTeamSummary
    players: List[TSidePlayerSummary] = Field(default_factory=list)
    rounds: List[TSideRoundDetail] = Field(default_factory=list)

