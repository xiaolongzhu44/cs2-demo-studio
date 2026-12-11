import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  SkipBack,
  Repeat,
  Radar,
  Plus,
  Copy,
  Crosshair,
  Loader2,
  AlertCircle,
  Flame,
  Sliders,
  Check,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api';
import type {
  HighlightClip,
  KillEvent,
  RadarTarget,
  ReplayBounds,
  ReplayFrame,
  ReplayPlayerFrame,
  ReplayResponse,
} from '../types';
import {
  buildCs2JumpCommand,
  copyToClipboard,
  formatShortSec,
  formatWeaponName,
  getMapMeta,
  normalizeTeam,
} from '../utils/format';
import { KillfeedRow } from '../components/KillfeedBadge';

interface RadarPreviewViewProps {
  target: RadarTarget | null;
  highlights: HighlightClip[];
  queuedHighlightIds: Set<number>;
  onSelectTarget: (target: RadarTarget) => void;
  onSaveClipToQueue: (payload: {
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
  }) => Promise<void>;
  onToast: (type: 'success' | 'error' | 'info' | 'warning', title: string, description?: string) => void;
}

const SPEEDS = [0.25, 0.5, 1, 2, 4];

function computeSafeBounds(bounds: ReplayBounds | undefined, frames: ReplayFrame[]): ReplayBounds {
  if (
    bounds &&
    Number.isFinite(bounds.min_x) &&
    Number.isFinite(bounds.max_x) &&
    Number.isFinite(bounds.min_y) &&
    Number.isFinite(bounds.max_y) &&
    bounds.max_x > bounds.min_x &&
    bounds.max_y > bounds.min_y
  ) {
    return bounds;
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const f of frames) {
    for (const p of f.players) {
      if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.y > maxY) maxY = p.y;
      }
    }
  }
  if (!Number.isFinite(minX)) {
    return { min_x: -2000, max_x: 2000, min_y: -2000, max_y: 2000 };
  }
  const padX = Math.max(250, (maxX - minX) * 0.12);
  const padY = Math.max(250, (maxY - minY) * 0.12);
  return {
    min_x: minX - padX,
    max_x: maxX + padX,
    min_y: minY - padY,
    max_y: maxY + padY,
  };
}

function lerpAngleDeg(a: number, b: number, t: number): number {
  let diff = ((b - a + 540) % 360) - 180;
  return a + diff * t;
}

function interpolatePlayers(frames: ReplayFrame[], tick: number): ReplayPlayerFrame[] {
  if (frames.length === 0) return [];
  if (tick <= frames[0].tick) return frames[0].players;
  if (tick >= frames[frames.length - 1].tick) return frames[frames.length - 1].players;

  // Binary search for frame <= tick
  let lo = 0;
  let hi = frames.length - 1;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].tick <= tick) lo = mid;
    else hi = mid;
  }

  const f1 = frames[lo];
  const f2 = frames[hi];
  const span = Math.max(1, f2.tick - f1.tick);
  const alpha = Math.max(0, Math.min(1, (tick - f1.tick) / span));

  const nextMap = new Map<string, ReplayPlayerFrame>();
  for (const p of f2.players) {
    nextMap.set(p.steamid || p.name, p);
  }

  return f1.players.map((p1) => {
    const p2 = nextMap.get(p1.steamid || p1.name);
    if (!p2 || !p1.alive || !p2.alive) return alpha > 0.5 && p2 ? p2 : p1;
    return {
      ...p1,
      x: p1.x + (p2.x - p1.x) * alpha,
      y: p1.y + (p2.y - p1.y) * alpha,
      yaw: lerpAngleDeg(p1.yaw || 0, p2.yaw || 0, alpha),
      hp: Math.round(p1.hp + (p2.hp - p1.hp) * alpha),
    };
  });
}

export const RadarPreviewView: React.FC<RadarPreviewViewProps> = ({
  target,
  highlights,
  queuedHighlightIds,
  onSelectTarget,
  onSaveClipToQueue,
  onToast,
}) => {
  const [preRollSec, setPreRollSec] = useState(3);
  const [postRollSec, setPostRollSec] = useState(2);
  const [clipNote, setClipNote] = useState('');

  const [replay, setReplay] = useState<ReplayResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [currentTick, setCurrentTick] = useState(0);
  const [savingClip, setSavingClip] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const lastTimeRef = useRef<number>(0);

  const tickrate = replay?.tickrate || target?.tickrate || 64;

  const effectiveStartTick = useMemo(() => {
    if (!target) return 0;
    const base = target.highlight?.first_kill_tick ?? target.startTick;
    return Math.max(0, Math.round(base - preRollSec * tickrate));
  }, [target, preRollSec, tickrate]);

  const effectiveEndTick = useMemo(() => {
    if (!target) return 0;
    const base = target.highlight?.last_kill_tick ?? target.endTick;
    return Math.max(effectiveStartTick + tickrate, Math.round(base + postRollSec * tickrate));
  }, [target, postRollSec, tickrate, effectiveStartTick]);

  const fetchReplay = useCallback(async () => {
    if (!target) return;
    setLoading(true);
    setError(null);
    setPlaying(false);
    try {
      const start = Math.max(
        0,
        Math.round((target.highlight?.first_kill_tick ?? target.startTick) - preRollSec * (target.tickrate || 64)),
      );
      const end = Math.max(
        start + 64,
        Math.round((target.highlight?.last_kill_tick ?? target.endTick) + postRollSec * (target.tickrate || 64)),
      );
      const data = await api.getReplay(target.demoId, start, end, 8);
      setReplay(data);
      const firstTick = data.frames?.[0]?.tick ?? start;
      setCurrentTick(firstTick);
      if (data.frames && data.frames.length > 1) {
        setPlaying(true);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setError(msg);
      setReplay(null);
    } finally {
      setLoading(false);
    }
  }, [target, preRollSec, postRollSec]);

  useEffect(() => {
    if (target) {
      fetchReplay();
    } else {
      setReplay(null);
    }
  }, [target?.demoId, target?.startTick, target?.endTick, target?.highlight?.id]);

  const frames = replay?.frames || [];
  const kills: KillEvent[] = useMemo(() => {
    const list = replay?.kills?.length ? replay.kills : target?.highlight?.kills || [];
    return [...list].sort((a, b) => a.tick - b.tick);
  }, [replay, target]);

  const minTick = frames.length > 0 ? frames[0].tick : effectiveStartTick;
  const maxTick = frames.length > 0 ? frames[frames.length - 1].tick : effectiveEndTick;
  const totalTicks = Math.max(1, maxTick - minTick);

  // Playback animation loop
  useEffect(() => {
    if (!playing || frames.length < 2) {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      return;
    }

    lastTimeRef.current = performance.now();
    const step = (now: number) => {
      const dt = Math.min(0.1, (now - lastTimeRef.current) / 1000);
      lastTimeRef.current = now;
      setCurrentTick((prev) => {
        const next = prev + dt * tickrate * speed;
        if (next >= maxTick) {
          if (loop) return minTick;
          setPlaying(false);
          return maxTick;
        }
        return next;
      });
      rafRef.current = requestAnimationFrame(step);
    };

    rafRef.current = requestAnimationFrame(step);
    return () => {
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    };
  }, [playing, speed, tickrate, minTick, maxTick, loop, frames.length]);

  const currentPlayers = useMemo(
    () => interpolatePlayers(frames, currentTick),
    [frames, currentTick],
  );

  // Active killfeed synchronized to currentTick (kills within last 5.5s)
  const liveKillfeed = useMemo(() => {
    const windowTicks = tickrate * 5.5;
    return kills
      .filter((k) => k.tick <= currentTick && k.tick >= currentTick - windowTicks)
      .slice(-5);
  }, [kills, currentTick, tickrate]);

  const aliveCounts = useMemo(() => {
    let ct = 0;
    let t = 0;
    for (const p of currentPlayers) {
      if (!p.alive) continue;
      const team = normalizeTeam(p.team);
      if (team === 'CT') ct++;
      else if (team === 'T') t++;
    }
    return { ct, t };
  }, [currentPlayers]);

  // Draw Tactical 2D Radar Canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const rect = container.getBoundingClientRect();
    const width = Math.max(320, Math.floor(rect.width));
    const height = Math.max(320, Math.floor(rect.height));
    const dpr = window.devicePixelRatio || 1;

    if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
    }

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Background fill
    ctx.fillStyle = '#090c12';
    ctx.fillRect(0, 0, width, height);

    // Subtle radial tactical vignette
    const grad = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      40,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.65,
    );
    grad.addColorStop(0, 'rgba(30, 41, 59, 0.25)');
    grad.addColorStop(1, 'rgba(9, 12, 18, 0.92)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // Coordinate Grid
    const gridSpacing = 44;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.07)';
    ctx.lineWidth = 1;
    for (let x = gridSpacing; x < width; x += gridSpacing) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = gridSpacing; y < height; y += gridSpacing) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Crosshair center axis lines
    ctx.strokeStyle = 'rgba(245, 158, 11, 0.08)';
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(width / 2, 0);
    ctx.lineTo(width / 2, height);
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // Map Watermark
    const mapName = (replay?.map_name || target?.mapName || 'CS2 RADAR').toUpperCase();
    ctx.fillStyle = 'rgba(148, 163, 184, 0.06)';
    ctx.font = '900 42px "Inter", "Microsoft YaHei UI", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(mapName, width / 2, height / 2);

    const bounds = computeSafeBounds(replay?.bounds, frames);
    const pad = 48;
    const worldW = Math.max(1, bounds.max_x - bounds.min_x);
    const worldH = Math.max(1, bounds.max_y - bounds.min_y);
    const scale = Math.min((width - pad * 2) / worldW, (height - pad * 2) / worldH);
    const offsetX = (width - worldW * scale) / 2;
    const offsetY = (height - worldH * scale) / 2;

    const toScreen = (wx: number, wy: number) => ({
      sx: offsetX + (wx - bounds.min_x) * scale,
      sy: height - (offsetY + (wy - bounds.min_y) * scale),
    });

    // Draw subtle player movement trail for focal player
    if (target?.focusPlayer && frames.length > 1) {
      ctx.beginPath();
      let started = false;
      for (const f of frames) {
        if (f.tick > currentTick) break;
        const fp = f.players.find(
          (p) => p.name.toLowerCase() === target.focusPlayer?.toLowerCase() && p.alive,
        );
        if (!fp) continue;
        const { sx, sy } = toScreen(fp.x, fp.y);
        if (!started) {
          ctx.moveTo(sx, sy);
          started = true;
        } else {
          ctx.lineTo(sx, sy);
        }
      }
      ctx.strokeStyle = 'rgba(245, 158, 11, 0.35)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // Draw kill flash pulse rings when tick recently crossed a kill
    const flashWindow = tickrate * 1.2;
    for (const k of kills) {
      const age = currentTick - k.tick;
      if (age >= 0 && age <= flashWindow) {
        const progress = age / flashWindow;
        const victimPlayer = currentPlayers.find(
          (p) => p.name.toLowerCase() === (k.victim || '').toLowerCase(),
        );
        const vx = k.victim_x ?? victimPlayer?.x;
        const vy = k.victim_y ?? victimPlayer?.y;
        if (vx !== undefined && vy !== undefined && Number.isFinite(vx) && Number.isFinite(vy)) {
          const { sx, sy } = toScreen(vx, vy);
          ctx.beginPath();
          ctx.arc(sx, sy, 8 + progress * 24, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(239, 68, 68, ${Math.max(0, 0.85 * (1 - progress))})`;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
      }
    }

    // Draw dead players first so living players stay crisp on top
    for (const p of currentPlayers) {
      if (p.alive) continue;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const { sx, sy } = toScreen(p.x, p.y);
      const team = normalizeTeam(p.team);
      ctx.strokeStyle =
        team === 'CT' ? 'rgba(56, 189, 248, 0.38)' : 'rgba(251, 146, 60, 0.38)';
      ctx.lineWidth = 2;
      const r = 5;
      ctx.beginPath();
      ctx.moveTo(sx - r, sy - r);
      ctx.lineTo(sx + r, sy + r);
      ctx.moveTo(sx + r, sy - r);
      ctx.lineTo(sx - r, sy + r);
      ctx.stroke();
    }

    // Draw alive players
    for (const p of currentPlayers) {
      if (!p.alive) continue;
      if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
      const { sx, sy } = toScreen(p.x, p.y);
      const team = normalizeTeam(p.team);
      const isFocus =
        !!target?.focusPlayer &&
        p.name.toLowerCase() === target.focusPlayer.toLowerCase();

      const mainColor = team === 'CT' ? '#38bdf8' : team === 'T' ? '#fb923c' : '#94a3b8';
      const coneColor =
        team === 'CT'
          ? 'rgba(56, 189, 248, 0.22)'
          : team === 'T'
            ? 'rgba(251, 146, 60, 0.22)'
            : 'rgba(148, 163, 184, 0.18)';

      // Facing direction cone (Source engine yaw: 0=+X, 90=+Y; screen Y is down so negate angle)
      const rad = -((p.yaw || 0) * Math.PI) / 180;
      const coneSpread = Math.PI / 5.5;
      const coneRadius = isFocus ? 38 : 30;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.arc(sx, sy, coneRadius, rad - coneSpread, rad + coneSpread);
      ctx.closePath();
      ctx.fillStyle = isFocus ? 'rgba(245, 158, 11, 0.26)' : coneColor;
      ctx.fill();

      // Focal player gold halo
      if (isFocus) {
        ctx.beginPath();
        ctx.arc(sx, sy, 14.5, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(245, 158, 11, 0.9)';
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      // Health Ring
      const hpRatio = Math.max(0, Math.min(1, (p.hp || 0) / 100));
      ctx.beginPath();
      ctx.arc(sx, sy, 10.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(sx, sy, 10.5, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
      ctx.strokeStyle = hpRatio > 0.5 ? '#22c55e' : hpRatio > 0.25 ? '#f59e0b' : '#ef4444';
      ctx.lineWidth = 2.4;
      ctx.stroke();

      // Player Dot
      ctx.beginPath();
      ctx.arc(sx, sy, 7.2, 0, Math.PI * 2);
      ctx.fillStyle = mainColor;
      ctx.fill();
      ctx.strokeStyle = '#0b0e14';
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // C4 Badge
      if (p.has_c4) {
        ctx.beginPath();
        ctx.arc(sx + 8, sy - 8, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = '#ef4444';
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 7px monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('C4', sx + 8, sy - 7.8);
      }

      // Name & Weapon label
      const label = p.name.length > 12 ? `${p.name.slice(0, 11)}…` : p.name;
      const wep = p.weapon ? formatWeaponName(p.weapon) : '';
      ctx.font = `${isFocus ? '700' : '600'} 10px "Microsoft YaHei UI", "Inter", sans-serif`;
      const textW = Math.max(ctx.measureText(label).width, wep ? ctx.measureText(wep).width : 0) + 10;
      const boxH = wep ? 24 : 14;
      const bx = sx - textW / 2;
      const by = sy + 14;

      ctx.fillStyle = isFocus ? 'rgba(245, 158, 11, 0.2)' : 'rgba(11, 14, 20, 0.84)';
      ctx.strokeStyle = isFocus ? 'rgba(245, 158, 11, 0.7)' : 'rgba(51, 65, 85, 0.75)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, textW, boxH, 4);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = isFocus ? '#fde68a' : '#f1f5f9';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, sx, by + 2.5);

      if (wep) {
        ctx.font = '500 9px "Consolas", monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(wep, sx, by + 13);
      }
    }

    ctx.restore();
  }, [currentPlayers, currentTick, frames, kills, replay, target, tickrate]);

  const handleSaveClip = async () => {
    if (!target) return;
    setSavingClip(true);
    try {
      if (target.highlight) {
        await onSaveClipToQueue({
          highlight_id: target.highlight.id,
          pre_roll_sec: preRollSec,
          post_roll_sec: postRollSec,
          note: clipNote.trim(),
          custom_start_tick: effectiveStartTick,
          custom_end_tick: effectiveEndTick,
        });
      } else {
        await onSaveClipToQueue({
          demo_id: target.demoId,
          demo_filename: target.demoFilename,
          demo_path: target.demoPath,
          map_name: target.mapName,
          round_num: target.roundNum || 0,
          player_name: target.focusPlayer || '',
          title: target.title || `${target.mapName} R${target.roundNum || 0} 片段`,
          start_tick: effectiveStartTick,
          end_tick: effectiveEndTick,
          pre_roll_sec: preRollSec,
          post_roll_sec: postRollSec,
          note: clipNote.trim(),
          custom_start_tick: effectiveStartTick,
          custom_end_tick: effectiveEndTick,
        });
      }
    } finally {
      setSavingClip(false);
    }
  };

  const handleCopyCommand = async () => {
    if (!target) return;
    const cmd = buildCs2JumpCommand(target.demoPath || target.demoFilename, effectiveStartTick, target.focusPlayer);
    const ok = await copyToClipboard(cmd);
    if (ok) onToast('success', '已复制当前时间点 CS2 命令', cmd);
  };

  const handleLaunchCs2 = async () => {
    if (!target) return;
    try {
      const res = await api.launchCs2({
        demo_path: target.demoPath || target.demoFilename,
        start_tick: effectiveStartTick,
        player_name: target.focusPlayer,
      });
      if (res.ok) onToast('success', '正在启动 CS2 播放', res.message || res.command);
      else onToast('warning', '无法启动本地 CS2', res.message || res.command);
    } catch (err) {
      onToast('error', '启动 CS2 失败', err instanceof Error ? err.message : String(err));
    }
  };

  const mapMeta = getMapMeta(replay?.map_name || target?.mapName);
  const elapsedSec = Math.max(0, (currentTick - minTick) / tickrate);
  const totalSec = totalTicks / tickrate;
  const isAlreadyQueued = target?.highlight ? queuedHighlightIds.has(target.highlight.id) : false;

  if (!target) {
    return (
      <div className="p-5 max-w-[1200px] mx-auto space-y-5">
        <div className="rounded-2xl bg-[#121722] border border-slate-800 p-8 text-center space-y-3">
          <div className="w-14 h-14 rounded-2xl bg-amber-500/12 border border-amber-500/35 flex items-center justify-center mx-auto">
            <Radar className="w-7 h-7 text-amber-400" />
          </div>
          <h2 className="text-base font-bold text-slate-100">选择一个高光片段启动 2D 战术回放</h2>
          <p className="text-xs text-slate-400 max-w-lg mx-auto">
            无需打开 CS2 客户端，即可在交互式 2D 战术雷达中回放走位、视角锥、血量环与实时击杀播报，精调前摇/后摇后直接加入集锦清单。
          </p>
        </div>

        {highlights.length > 0 && (
          <div className="space-y-2.5">
            <div className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <Flame className="w-4 h-4 text-amber-400" />
              推荐高光快速预览
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {highlights.slice(0, 9).map((h) => (
                <button
                  key={h.id}
                  onClick={() =>
                    onSelectTarget({
                      demoId: h.demo_id,
                      demoFilename: h.demo_filename,
                      demoPath: h.demo_path,
                      mapName: h.map_name,
                      startTick: h.start_tick,
                      endTick: h.end_tick,
                      focusPlayer: h.player_name,
                      roundNum: h.round_num,
                      title: h.title,
                      highlight: h,
                    })
                  }
                  className="p-3.5 rounded-xl bg-[#121722] hover:bg-[#1b2232] border border-slate-800 hover:border-amber-500/50 text-left transition-all cursor-pointer space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-amber-300 truncate">{h.player_name}</span>
                    <span className="text-[11px] font-mono-num font-bold text-red-300">
                      热度 {Math.round(h.score)}
                    </span>
                  </div>
                  <div className="text-xs text-slate-200 truncate">{h.title}</div>
                  <div className="text-[11px] font-mono-num text-slate-500 flex items-center justify-between">
                    <span>{h.map_name} · R{h.round_num}</span>
                    <span>{formatShortSec(h.duration_sec)}</span>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col xl:flex-row gap-4 p-4 overflow-y-auto xl:overflow-hidden">
      {/* Main Canvas + Controls Column */}
      <div className="flex-1 min-w-0 flex flex-col gap-3 min-h-[520px]">
        {/* Radar Stage */}
        <div
          ref={containerRef}
          className="relative flex-1 min-h-[380px] rounded-xl bg-[#090c12] border border-slate-800 overflow-hidden shadow-2xl"
        >
          <canvas ref={canvasRef} className="block w-full h-full" />

          {/* Top-Left Tactical HUD */}
          <div className="absolute top-3 left-3 flex flex-col gap-1.5 pointer-events-none">
            <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b0e14]/90 border border-slate-700/80 backdrop-blur-sm">
              <span className={`text-xs font-black ${mapMeta.textClass}`}>
                {replay?.map_name || target.mapName || 'UNKNOWN'}
              </span>
              {target.roundNum && (
                <span className="text-[11px] font-mono-num text-slate-400">
                  R{target.roundNum}
                </span>
              )}
              <span className="w-px h-3 bg-slate-700" />
              <span className="font-mono-num text-xs font-bold text-[#38bdf8]">
                CT {aliveCounts.ct}
              </span>
              <span className="text-slate-600 text-[10px]">vs</span>
              <span className="font-mono-num text-xs font-bold text-[#fb923c]">
                {aliveCounts.t} T
              </span>
            </div>

            <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-md bg-[#0b0e14]/85 border border-slate-800 text-[11px] font-mono-num text-slate-300 w-fit">
              <span>TICK {Math.round(currentTick)}</span>
              <span className="text-slate-600">|</span>
              <span className="text-amber-300">
                {elapsedSec.toFixed(1)}s / {totalSec.toFixed(1)}s
              </span>
            </div>
          </div>

          {/* Top-Right Synchronized CS2 Killfeed Overlay */}
          {liveKillfeed.length > 0 && (
            <div className="absolute top-3 right-3 flex flex-col items-end gap-1.5 pointer-events-none max-w-[48%]">
              {liveKillfeed.map((k, idx) => (
                <KillfeedRow
                  key={`${k.tick}-${k.victim}-${idx}`}
                  kill={k}
                  highlightPlayer={target.focusPlayer}
                  compact
                />
              ))}
            </div>
          )}

          {/* Bottom-Left Legend */}
          <div className="absolute bottom-3 left-3 flex items-center gap-3 px-2.5 py-1 rounded-md bg-[#0b0e14]/80 border border-slate-800/90 text-[10px] text-slate-400 pointer-events-none">
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#38bdf8]" /> CT
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="w-2.5 h-2.5 rounded-full bg-[#fb923c]" /> T
            </span>
            {target.focusPlayer && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                <span className="w-2.5 h-2.5 rounded-full border-2 border-amber-400" />
                {target.focusPlayer}
              </span>
            )}
          </div>

          {/* Loading / Error Overlay */}
          {loading && (
            <div className="absolute inset-0 bg-[#0b0e14]/80 backdrop-blur-xs flex flex-col items-center justify-center gap-2.5">
              <Loader2 className="w-8 h-8 animate-spin text-amber-400" />
              <span className="text-xs font-medium text-slate-200">
                正在提取 2D 坐标帧与视角轨迹...
              </span>
            </div>
          )}

          {!loading && error && (
            <div className="absolute inset-0 bg-[#0b0e14]/90 flex flex-col items-center justify-center gap-3 p-6 text-center">
              <AlertCircle className="w-9 h-9 text-red-400" />
              <div className="text-sm font-bold text-slate-100">无法加载 2D 回放轨迹</div>
              <p className="text-xs text-slate-400 max-w-md">{error}</p>
              <button
                onClick={fetchReplay}
                className="px-4 py-1.5 rounded-lg bg-amber-500 text-[#0b0e14] text-xs font-bold cursor-pointer"
              >
                重试加载
              </button>
            </div>
          )}

          {!loading && !error && frames.length === 0 && (
            <div className="absolute inset-0 bg-[#0b0e14]/85 flex flex-col items-center justify-center gap-2 p-6 text-center">
              <Radar className="w-8 h-8 text-slate-500" />
              <div className="text-xs text-slate-400">
                当前时间范围没有可用的玩家坐标帧（可能是精简 Demo 或非 Source 2 录像）
              </div>
            </div>
          )}
        </div>

        {/* Playback Transport & Scrubber Bar */}
        <div className="rounded-xl bg-[#121722] border border-slate-800 p-3.5 space-y-3 shrink-0">
          {/* Interactive Timeline with Kill Tick Markers */}
          <div className="relative pt-2 pb-1">
            <div className="relative h-2.5 rounded-full bg-[#0b0e14] border border-slate-800">
              {/* Filled progress */}
              <div
                className="absolute inset-y-0 left-0 rounded-full bg-gradient-to-r from-amber-600 to-amber-400 pointer-events-none"
                style={{
                  width: `${Math.max(0, Math.min(100, ((currentTick - minTick) / totalTicks) * 100))}%`,
                }}
              />

              {/* Kill Tick Markers */}
              {kills.map((k, idx) => {
                const pct = ((k.tick - minTick) / totalTicks) * 100;
                if (pct < 0 || pct > 100) return null;
                const isFocusKill =
                  target.focusPlayer &&
                  k.attacker?.toLowerCase() === target.focusPlayer.toLowerCase();
                return (
                  <button
                    key={`${k.tick}-${idx}`}
                    onClick={() => setCurrentTick(Math.max(minTick, k.tick - tickrate * 0.8))}
                    title={`Tick ${k.tick}: ${k.attacker} [${formatWeaponName(k.weapon)}] ${k.victim}`}
                    style={{ left: `${pct}%` }}
                    className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-4 rounded-sm z-10 transition-transform hover:scale-125 cursor-pointer ${
                      isFocusKill
                        ? 'bg-red-500 border border-amber-300 shadow-[0_0_8px_rgba(239,68,68,0.85)]'
                        : 'bg-amber-400/80 border border-[#0b0e14]'
                    }`}
                  />
                );
              })}

              {/* Native range scrubber overlay */}
              <input
                type="range"
                min={minTick}
                max={maxTick}
                step={1}
                value={Math.round(currentTick)}
                onChange={(e) => setCurrentTick(Number(e.target.value))}
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-20"
              />
            </div>
          </div>

          {/* Transport buttons & Speed selector */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPlaying((p) => !p)}
                disabled={frames.length < 2}
                className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-[#0b0e14] text-xs font-black cursor-pointer disabled:opacity-40"
              >
                {playing ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{playing ? '暂停' : '播放'}</span>
              </button>

              <button
                onClick={() => setCurrentTick(minTick)}
                title="回到起点"
                className="p-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-300 border border-slate-700 cursor-pointer"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => setLoop((l) => !l)}
                title="循环播放"
                className={`p-2 rounded-lg border cursor-pointer ${
                  loop
                    ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                    : 'bg-[#1b2232] text-slate-400 border-slate-700'
                }`}
              >
                <Repeat className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="flex items-center gap-1 bg-[#0b0e14] p-1 rounded-lg border border-slate-800">
              <span className="text-[11px] text-slate-500 px-1.5">倍速</span>
              {SPEEDS.map((s) => (
                <button
                  key={s}
                  onClick={() => setSpeed(s)}
                  className={`px-2 py-1 rounded text-[11px] font-mono-num font-bold cursor-pointer transition-colors ${
                    speed === s
                      ? 'bg-amber-500 text-[#0b0e14]'
                      : 'text-slate-400 hover:text-slate-100'
                  }`}
                >
                  {s}x
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Right Inspector & Clip Trimming Panel */}
      <aside className="w-full xl:w-[340px] shrink-0 rounded-xl bg-[#121722] border border-slate-800 p-4 flex flex-col justify-between gap-4 xl:overflow-y-auto">
        <div className="space-y-4">
          {/* Active Clip Title & Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-400">
                当前预览片段
              </span>
              {highlights.length > 1 && (
                <select
                  value={target.highlight?.id ?? ''}
                  onChange={(e) => {
                    const id = Number(e.target.value);
                    const found = highlights.find((h) => h.id === id);
                    if (found) {
                      onSelectTarget({
                        demoId: found.demo_id,
                        demoFilename: found.demo_filename,
                        demoPath: found.demo_path,
                        mapName: found.map_name,
                        startTick: found.start_tick,
                        endTick: found.end_tick,
                        focusPlayer: found.player_name,
                        roundNum: found.round_num,
                        title: found.title,
                        highlight: found,
                      });
                    }
                  }}
                  className="max-w-[175px] px-2 py-1 rounded bg-[#0b0e14] border border-slate-700 text-[11px] text-slate-300 focus:outline-none"
                >
                  <option value="" disabled>
                    切换高光...
                  </option>
                  {highlights.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.player_name} · {h.title}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div className="p-3 rounded-lg bg-[#0b0e14] border border-slate-800 space-y-1">
              <div className="text-sm font-bold text-slate-100">
                {target.title || `${target.mapName} 片段`}
              </div>
              <div className="text-[11px] font-mono-num text-slate-400 truncate" title={target.demoFilename}>
                {target.demoFilename}
              </div>
              <div className="text-[11px] font-mono-num text-amber-300">
                窗口: Tick {effectiveStartTick} → {effectiveEndTick} ({formatShortSec((effectiveEndTick - effectiveStartTick) / tickrate)})
              </div>
            </div>
          </div>

          {/* Pre-roll & Post-roll Sliders */}
          <div className="space-y-3 pt-3 border-t border-slate-800/80">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <Sliders className="w-3.5 h-3.5 text-amber-400" />
                剪辑前后余量精调
              </span>
              <button
                onClick={fetchReplay}
                disabled={loading}
                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-[#1b2232] hover:bg-slate-700 text-[11px] text-amber-300 border border-slate-700 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
                <span>应用范围</span>
              </button>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">前摇 Pre-roll (首杀前)</span>
                <span className="font-mono-num font-bold text-amber-300">{preRollSec} 秒</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                step={0.5}
                value={preRollSec}
                onChange={(e) => setPreRollSec(Number(e.target.value))}
                className="w-full esports-slider"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">后摇 Post-roll (末杀后)</span>
                <span className="font-mono-num font-bold text-amber-300">{postRollSec} 秒</span>
              </div>
              <input
                type="range"
                min={0}
                max={10}
                step={0.5}
                value={postRollSec}
                onChange={(e) => setPostRollSec(Number(e.target.value))}
                className="w-full esports-slider"
              />
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">剪辑备注 (可选)</label>
              <input
                type="text"
                value={clipNote}
                onChange={(e) => setClipNote(e.target.value)}
                placeholder="例如：BGM 鼓点卡位 / 0.25x 慢放"
                className="w-full px-2.5 py-1.5 rounded-lg bg-[#0b0e14] border border-slate-700/80 focus:border-amber-500/60 focus:outline-none text-xs text-slate-200 placeholder:text-slate-600"
              />
            </div>
          </div>

          {/* Kill Jump List */}
          {kills.length > 0 && (
            <div className="space-y-2 pt-3 border-t border-slate-800/80">
              <div className="text-xs font-bold text-slate-200 flex items-center gap-1.5">
                <Crosshair className="w-3.5 h-3.5 text-red-400" />
                击杀时间节点 (点击跳转)
              </div>
              <div className="space-y-1.5 max-h-[190px] overflow-y-auto pr-1">
                {kills.map((k, idx) => {
                  const active = Math.abs(currentTick - k.tick) < tickrate * 0.7;
                  return (
                    <button
                      key={`${k.tick}-${idx}`}
                      onClick={() => setCurrentTick(Math.max(minTick, k.tick - tickrate * 1.2))}
                      className={`w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left text-[11px] transition-colors cursor-pointer ${
                        active
                          ? 'bg-red-500/15 border-red-500/50 text-red-100'
                          : 'bg-[#0b0e14] border-slate-800 hover:border-slate-600 text-slate-300'
                      }`}
                    >
                      <span className="truncate">
                        <strong className="text-amber-300">{k.attacker}</strong> → {k.victim}
                        <span className="text-slate-500 ml-1">[{formatWeaponName(k.weapon)}]</span>
                      </span>
                      <span className="font-mono-num text-[10px] text-slate-500 shrink-0">
                        {((k.tick - minTick) / tickrate).toFixed(1)}s
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Bottom Actions */}
        <div className="pt-3 border-t border-slate-800/80 space-y-2">
          <button
            onClick={handleSaveClip}
            disabled={savingClip}
            className="w-full py-2.5 rounded-xl bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-[#0b0e14] font-black text-xs flex items-center justify-center gap-1.5 shadow-[0_0_18px_rgba(245,158,11,0.28)] cursor-pointer disabled:opacity-40"
          >
            {savingClip ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : isAlreadyQueued ? (
              <Check className="w-4 h-4 stroke-[2.5]" />
            ) : (
              <Plus className="w-4 h-4 stroke-[2.5]" />
            )}
            <span>{isAlreadyQueued ? '更新/再次保存到集锦清单' : '保存此片段到集锦清单'}</span>
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={handleCopyCommand}
              className="py-2 rounded-lg bg-[#1b2232] hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>复制跳转命令</span>
            </button>
            <button
              onClick={handleLaunchCs2}
              className="py-2 rounded-lg bg-[#1b2232] hover:bg-sky-500/20 hover:text-sky-300 text-slate-200 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" />
              <span>启动 CS2</span>
            </button>
          </div>
        </div>
      </aside>
    </div>
  );
};
