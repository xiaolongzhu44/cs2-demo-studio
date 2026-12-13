import React, { useEffect, useRef } from 'react';
import type {
  ReplayBounds,
  TSidePackCentroidPoint,
  TSideRound,
  TSideRoundPlayerRole,
} from '../types';

interface TSideRoundMapCanvasProps {
  mapName: string;
  round: TSideRound;
  highlightSteamId?: string | null;
}

export const ROLE_META: Record<
  string,
  { label: string; color: string; bgClass: string; textClass: string; borderClass: string }
> = {
  entry: {
    label: '突破手',
    color: '#fb923c',
    bgClass: 'bg-orange-500/15',
    textClass: 'text-orange-300',
    borderClass: 'border-orange-500/40',
  },
  trade: {
    label: '补枪手',
    color: '#fbbf24',
    bgClass: 'bg-amber-500/15',
    textClass: 'text-amber-300',
    borderClass: 'border-amber-500/40',
  },
  support: {
    label: '道具支援',
    color: '#38bdf8',
    bgClass: 'bg-sky-500/15',
    textClass: 'text-sky-300',
    borderClass: 'border-sky-500/40',
  },
  lurker: {
    label: '自由人',
    color: '#a855f7',
    bgClass: 'bg-purple-500/15',
    textClass: 'text-purple-300',
    borderClass: 'border-purple-500/45',
  },
  flex: {
    label: '默认机动',
    color: '#94a3b8',
    bgClass: 'bg-slate-600/20',
    textClass: 'text-slate-300',
    borderClass: 'border-slate-500/40',
  },
};

function computeSafeBounds(
  bounds: ReplayBounds | undefined,
  centroid: TSidePackCentroidPoint[],
  roles: TSideRoundPlayerRole[],
): ReplayBounds {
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
  const absorb = (x: number, y: number) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  };
  centroid.forEach((p) => absorb(p.x, p.y));
  roles.forEach((r) => r.path.forEach((p) => absorb(p.x, p.y)));
  if (!Number.isFinite(minX)) {
    return { min_x: -2000, max_x: 2000, min_y: -2000, max_y: 2000 };
  }
  const padX = Math.max(240, (maxX - minX) * 0.14);
  const padY = Math.max(240, (maxY - minY) * 0.14);
  return {
    min_x: minX - padX,
    max_x: maxX + padX,
    min_y: minY - padY,
    max_y: maxY + padY,
  };
}

function getLurkerColor(player: TSideRoundPlayerRole): string {
  const ti = player.lurk_detail?.tumor_index ?? 50;
  if (ti >= 68) return '#ef4444'; // Crimson (tumor)
  if (ti >= 48) return '#f59e0b'; // Amber (disconnected warning)
  return '#10b981'; // Emerald (elite/solid lurker)
}

function closestPointAtTick<T extends { tick: number; x: number; y: number }>(
  pts: T[],
  targetTick: number,
): T | null {
  if (pts.length === 0) return null;
  let best = pts[0];
  let bestDiff = Math.abs(pts[0].tick - targetTick);
  for (let i = 1; i < pts.length; i++) {
    const diff = Math.abs(pts[i].tick - targetTick);
    if (diff < bestDiff) {
      bestDiff = diff;
      best = pts[i];
    }
  }
  return best;
}

export const TSideRoundMapCanvas: React.FC<TSideRoundMapCanvasProps> = ({
  mapName,
  round,
  highlightSteamId,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(340, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;

      if (
        canvas.width !== Math.floor(width * dpr) ||
        canvas.height !== Math.floor(height * dpr)
      ) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.save();
      ctx.scale(dpr, dpr);

      // Tactical dark background
      ctx.fillStyle = '#090c12';
      ctx.fillRect(0, 0, width, height);

      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        30,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.72,
      );
      grad.addColorStop(0, 'rgba(30, 41, 59, 0.25)');
      grad.addColorStop(1, 'rgba(9, 12, 18, 0.95)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Grid
      const gridStep = 40;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.06)';
      ctx.lineWidth = 1;
      for (let x = gridStep; x < width; x += gridStep) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = gridStep; y < height; y += gridStep) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Watermark
      ctx.fillStyle = 'rgba(148, 163, 184, 0.055)';
      ctx.font = '900 32px "Inter", "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        `${(mapName || 'CS2').toUpperCase()} · R${round.round_num} T侧`,
        width / 2,
        height / 2,
      );

      const safeBounds = computeSafeBounds(
        round.bounds,
        round.pack_centroid_path || [],
        round.player_roles || [],
      );
      const pad = 46;
      const worldW = Math.max(1, safeBounds.max_x - safeBounds.min_x);
      const worldH = Math.max(1, safeBounds.max_y - safeBounds.min_y);
      const scale = Math.min((width - pad * 2) / worldW, (height - pad * 2) / worldH);
      const offsetX = (width - worldW * scale) / 2;
      const offsetY = (height - worldH * scale) / 2;

      const toScreen = (wx: number, wy: number) => ({
        sx: offsetX + (wx - safeBounds.min_x) * scale,
        sy: height - (offsetY + (wy - safeBounds.min_y) * scale),
      });

      const centroid = round.pack_centroid_path || [];
      const roles = round.player_roles || [];
      const packPlayers = roles.filter((p) => !p.is_lurker);
      const lurkers = roles.filter((p) => p.is_lurker);

      // 1. Draw Main Pack Players (cohesive softer trails)
      for (const p of packPlayers) {
        if (!p.path || p.path.length < 2) continue;
        const meta = ROLE_META[p.role] || ROLE_META.flex;
        const isHighlighted = highlightSteamId && p.steamid === highlightSteamId;
        ctx.beginPath();
        p.path.forEach((pt, idx) => {
          const { sx, sy } = toScreen(pt.x, pt.y);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.strokeStyle = meta.color;
        ctx.globalAlpha = isHighlighted ? 0.92 : 0.45;
        ctx.lineWidth = isHighlighted ? 3 : 1.8;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.globalAlpha = 1;
      }

      // 2. Draw Main Pack Centroid Vector (bold dashed cyan) + Execute Zone Circle
      if (centroid.length >= 2) {
        ctx.save();
        ctx.beginPath();
        centroid.forEach((pt, idx) => {
          const { sx, sy } = toScreen(pt.x, pt.y);
          if (idx === 0) ctx.moveTo(sx, sy);
          else ctx.lineTo(sx, sy);
        });
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 3.2;
        ctx.setLineDash([8, 5]);
        ctx.stroke();
        ctx.restore();

        // Shaded pack execute zone
        const execPt =
          round.pack_execute_tick !== null
            ? closestPointAtTick(centroid, round.pack_execute_tick)
            : centroid[centroid.length - 1];
        if (execPt) {
          const { sx, sy } = toScreen(execPt.x, execPt.y);
          ctx.beginPath();
          ctx.arc(sx, sy, 26, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
          ctx.fill();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.65)';
          ctx.lineWidth = 1.6;
          ctx.setLineDash([4, 3]);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = '#bae6fd';
          ctx.font = '700 10px "Microsoft YaHei UI", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'bottom';
          ctx.fillText(
            `大部队 (${round.pack_size}人 · ${round.pack_zone || '主攻'})`,
            sx,
            sy - 29,
          );
        }
      }

      // 3. Draw Lurker Trajectories (vivid emerald / amber / crimson) + Distance Tether
      const refTick =
        round.pack_execute_tick ??
        (centroid.length > 0 ? centroid[Math.floor(centroid.length * 0.65)].tick : null);

      for (const lk of lurkers) {
        if (!lk.path || lk.path.length < 2) continue;
        const lColor = getLurkerColor(lk);

        // Draw segments (thicker when solo=true)
        for (let i = 1; i < lk.path.length; i++) {
          const prev = lk.path[i - 1];
          const curr = lk.path[i];
          const p1 = toScreen(prev.x, prev.y);
          const p2 = toScreen(curr.x, curr.y);
          ctx.beginPath();
          ctx.moveTo(p1.sx, p1.sy);
          ctx.lineTo(p2.sx, p2.sy);
          ctx.strokeStyle = lColor;
          ctx.lineWidth = curr.solo ? 3.8 : 2.0;
          ctx.globalAlpha = curr.solo ? 0.96 : 0.55;
          ctx.lineCap = 'round';
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        // Visual tether between lurker and pack centroid at execute/mid-round tick
        if (refTick !== null && centroid.length > 0) {
          const cPt = closestPointAtTick(centroid, refTick);
          const lPt = closestPointAtTick(lk.path, refTick);
          if (cPt && lPt) {
            const sc = toScreen(cPt.x, cPt.y);
            const sl = toScreen(lPt.x, lPt.y);
            const distM = Math.hypot(lPt.x - cPt.x, lPt.y - cPt.y) / 39.37;

            ctx.save();
            ctx.beginPath();
            ctx.moveTo(sc.sx, sc.sy);
            ctx.lineTo(sl.sx, sl.sy);
            ctx.strokeStyle = lColor;
            ctx.globalAlpha = 0.72;
            ctx.lineWidth = 1.6;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.restore();

            // Distance pill at midpoint of tether
            const mx = (sc.sx + sl.sx) / 2;
            const my = (sc.sy + sl.sy) / 2;
            const tag =
              (lk.lurk_detail?.tumor_index ?? 0) >= 68
                ? `脱节 ${distM.toFixed(0)}m`
                : `间距 ${distM.toFixed(0)}m`;
            ctx.font = '700 10px "JetBrains Mono", "Microsoft YaHei UI", monospace';
            const tw = ctx.measureText(tag).width + 10;
            ctx.fillStyle = 'rgba(11, 14, 20, 0.9)';
            ctx.strokeStyle = lColor;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.roundRect(mx - tw / 2, my - 9, tw, 18, 4);
            ctx.fill();
            ctx.stroke();
            ctx.fillStyle = lColor;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(tag, mx, my + 0.5);
          }
        }
      }

      // 4. Draw End / Contact Badges for all 5 T players
      for (const p of roles) {
        if (!p.path || p.path.length === 0) continue;
        const endPt = p.path[p.path.length - 1];
        const { sx, sy } = toScreen(endPt.x, endPt.y);
        const color = p.is_lurker
          ? getLurkerColor(p)
          : (ROLE_META[p.role] || ROLE_META.flex).color;

        if (p.is_lurker) {
          ctx.beginPath();
          ctx.arc(sx, sy, 12, 0, Math.PI * 2);
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.45;
          ctx.lineWidth = 2;
          ctx.stroke();
          ctx.globalAlpha = 1;
        }

        ctx.beginPath();
        ctx.arc(sx, sy, p.is_lurker ? 6.5 : 5, 0, Math.PI * 2);
        ctx.fillStyle = color;
        ctx.fill();
        ctx.strokeStyle = '#0b0e14';
        ctx.lineWidth = 1.6;
        ctx.stroke();

        // Compact label pill
        const shortName = p.name.length > 9 ? `${p.name.slice(0, 8)}…` : p.name;
        const text = `${p.is_lurker ? '★' : ''}${shortName} [${p.role_label || ROLE_META[p.role]?.label || p.role}]`;
        ctx.font = `${p.is_lurker ? '700' : '600'} 10px "Microsoft YaHei UI", sans-serif`;
        const tw = ctx.measureText(text).width + 10;
        const bx = Math.max(6, Math.min(width - tw - 6, sx - tw / 2));
        const by = Math.max(26, Math.min(height - 34, sy + 9));

        ctx.fillStyle = p.is_lurker ? 'rgba(18, 23, 34, 0.94)' : 'rgba(11, 14, 20, 0.82)';
        ctx.strokeStyle = p.is_lurker ? color : 'rgba(71, 85, 105, 0.7)';
        ctx.lineWidth = p.is_lurker ? 1.3 : 1;
        ctx.beginPath();
        ctx.roundRect(bx, by, tw, 17, 4);
        ctx.fill();
        ctx.stroke();

        ctx.fillStyle = p.is_lurker ? '#f8fafc' : '#cbd5e1';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(text, bx + tw / 2, by + 8.8);
      }

      // 5. Start spawn dot
      if (centroid.length > 0) {
        const start = toScreen(centroid[0].x, centroid[0].y);
        ctx.beginPath();
        ctx.arc(start.sx, start.sy, 7.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = '#fb923c';
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.fillStyle = '#fb923c';
        ctx.font = 'bold 9px "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('T', start.sx, start.sy + 0.5);
      }

      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [mapName, round, highlightSteamId]);

  const hasAnyPath =
    (round.pack_centroid_path && round.pack_centroid_path.length > 0) ||
    (round.player_roles && round.player_roles.some((p) => p.path && p.path.length > 0));

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[370px] xl:h-[430px] rounded-xl bg-[#090c12] border border-slate-800 overflow-hidden select-none"
    >
      <canvas ref={canvasRef} className="block w-full h-full" />

      {/* Top-Left Legend */}
      <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-2.5 px-2.5 py-1.5 rounded-lg bg-[#0b0e14]/90 border border-slate-800 text-[10px] text-slate-300 pointer-events-none">
        <span className="inline-flex items-center gap-1">
          <span className="w-3.5 h-0.5 border-t-2 border-dashed border-sky-400" />
          大部队重心
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-1 rounded-full bg-emerald-400" />
          高价值自由人
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-1 rounded-full bg-amber-400" />
          脱节隐患
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-1 rounded-full bg-red-500" />
          瘤子脱节轨迹
        </span>
      </div>

      {/* Bottom-Left Role Palette */}
      <div className="absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-2 px-2.5 py-1 rounded-lg bg-[#0b0e14]/88 border border-slate-800 text-[10px] text-slate-400 pointer-events-none">
        {(['entry', 'trade', 'support', 'flex'] as const).map((k) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span
              className="w-2 h-2 rounded-full"
              style={{ backgroundColor: ROLE_META[k].color }}
            />
            {ROLE_META[k].label}
          </span>
        ))}
      </div>

      {!hasAnyPath && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500 pointer-events-none">
          本回合暂无有效 T 侧轨迹数据
        </div>
      )}
    </div>
  );
};
