import React, { useEffect, useRef, useState } from 'react';
import type { ReplayBounds, ReviewPathPoint, ReviewRouteEvent } from '../types';

interface RoundRouteCanvasProps {
  mapName: string;
  roundNum: number;
  bounds?: ReplayBounds;
  path: ReviewPathPoint[];
  events: ReviewRouteEvent[];
  onClickEventTick?: (tick: number, label: string) => void;
}

export const MODE_COLORS: Record<string, { color: string; label: string }> = {
  run: { color: '#f59e0b', label: '奔跑' },
  walk: { color: '#38bdf8', label: '静步' },
  crouch: { color: '#a855f7', label: '蹲伏' },
  air: { color: '#22c55e', label: '跳跃' },
  idle: { color: '#64748b', label: '静止' },
};

function computeRouteBounds(
  bounds: ReplayBounds | undefined,
  path: ReviewPathPoint[],
  events: ReviewRouteEvent[],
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
  for (const p of path) {
    if (Number.isFinite(p.x) && Number.isFinite(p.y)) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  for (const e of events) {
    if (Number.isFinite(e.x) && Number.isFinite(e.y)) {
      if (e.x < minX) minX = e.x;
      if (e.x > maxX) maxX = e.x;
      if (e.y < minY) minY = e.y;
      if (e.y > maxY) maxY = e.y;
    }
  }
  if (!Number.isFinite(minX)) {
    return { min_x: -2000, max_x: 2000, min_y: -2000, max_y: 2000 };
  }
  const padX = Math.max(220, (maxX - minX) * 0.14);
  const padY = Math.max(220, (maxY - minY) * 0.14);
  return {
    min_x: minX - padX,
    max_x: maxX + padX,
    min_y: minY - padY,
    max_y: maxY + padY,
  };
}

interface ProjectedEvent {
  sx: number;
  sy: number;
  event: ReviewRouteEvent;
}

export const RoundRouteCanvas: React.FC<RoundRouteCanvasProps> = ({
  mapName,
  roundNum,
  bounds,
  path,
  events,
  onClickEventTick,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const projectedEventsRef = useRef<ProjectedEvent[]>([]);
  const [hovered, setHovered] = useState<ProjectedEvent | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;

    const draw = () => {
      const rect = container.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(320, Math.floor(rect.height));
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

      // Dark tactical canvas
      ctx.fillStyle = '#090c12';
      ctx.fillRect(0, 0, width, height);

      const grad = ctx.createRadialGradient(
        width * 0.5,
        height * 0.5,
        30,
        width * 0.5,
        height * 0.5,
        Math.max(width, height) * 0.7,
      );
      grad.addColorStop(0, 'rgba(30, 41, 59, 0.22)');
      grad.addColorStop(1, 'rgba(9, 12, 18, 0.94)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, width, height);

      // Grid lines
      const gridStep = 40;
      ctx.strokeStyle = 'rgba(148, 163, 184, 0.065)';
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
      ctx.font = '900 34px "Inter", "Microsoft YaHei UI", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`${(mapName || 'CS2').toUpperCase()} · R${roundNum}`, width / 2, height / 2);

      const safeBounds = computeRouteBounds(bounds, path, events);
      const pad = 42;
      const worldW = Math.max(1, safeBounds.max_x - safeBounds.min_x);
      const worldH = Math.max(1, safeBounds.max_y - safeBounds.min_y);
      const scale = Math.min((width - pad * 2) / worldW, (height - pad * 2) / worldH);
      const offsetX = (width - worldW * scale) / 2;
      const offsetY = (height - worldH * scale) / 2;

      const toScreen = (wx: number, wy: number) => ({
        sx: offsetX + (wx - safeBounds.min_x) * scale,
        sy: height - (offsetY + (wy - safeBounds.min_y) * scale),
      });

      // Draw movement path segments color-coded by movement mode
      if (path.length >= 2) {
        let accumDist = 0;
        for (let i = 1; i < path.length; i++) {
          const prev = path[i - 1];
          const curr = path[i];
          if (!Number.isFinite(prev.x) || !Number.isFinite(curr.x)) continue;
          const p1 = toScreen(prev.x, prev.y);
          const p2 = toScreen(curr.x, curr.y);
          const modeInfo = MODE_COLORS[curr.mode] || MODE_COLORS.run;

          // Subtle glow stroke
          ctx.beginPath();
          ctx.moveTo(p1.sx, p1.sy);
          ctx.lineTo(p2.sx, p2.sy);
          ctx.strokeStyle = modeInfo.color;
          ctx.lineWidth = curr.mode === 'idle' ? 2 : 3;
          ctx.lineCap = 'round';
          ctx.globalAlpha = curr.mode === 'idle' ? 0.55 : 0.9;
          ctx.stroke();
          ctx.globalAlpha = 1;

          // Direction chevron every ~52px of screen travel
          const segLen = Math.hypot(p2.sx - p1.sx, p2.sy - p1.sy);
          accumDist += segLen;
          if (accumDist >= 52 && segLen > 2) {
            accumDist = 0;
            const ang = Math.atan2(p2.sy - p1.sy, p2.sx - p1.sx);
            const mx = (p1.sx + p2.sx) / 2;
            const my = (p1.sy + p2.sy) / 2;
            const arrowSize = 5.5;
            ctx.beginPath();
            ctx.moveTo(mx + arrowSize * Math.cos(ang), my + arrowSize * Math.sin(ang));
            ctx.lineTo(
              mx - arrowSize * Math.cos(ang - Math.PI / 5),
              my - arrowSize * Math.sin(ang - Math.PI / 5),
            );
            ctx.moveTo(mx + arrowSize * Math.cos(ang), my + arrowSize * Math.sin(ang));
            ctx.lineTo(
              mx - arrowSize * Math.cos(ang + Math.PI / 5),
              my - arrowSize * Math.sin(ang + Math.PI / 5),
            );
            ctx.strokeStyle = '#f8fafc';
            ctx.lineWidth = 1.4;
            ctx.stroke();
          }
        }
      }

      // Draw Start Marker
      if (path.length > 0 && Number.isFinite(path[0].x)) {
        const start = toScreen(path[0].x, path[0].y);
        ctx.beginPath();
        ctx.arc(start.sx, start.sy, 8.5, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = '#34d399';
        ctx.lineWidth = 2.2;
        ctx.stroke();

        ctx.fillStyle = '#34d399';
        ctx.font = 'bold 9px "Microsoft YaHei UI", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('起', start.sx, start.sy + 0.5);
      }

      // Draw End Marker if survived
      if (path.length > 1) {
        const last = path[path.length - 1];
        const hasDeath = events.some((e) => e.type === 'death');
        if (!hasDeath && Number.isFinite(last.x)) {
          const end = toScreen(last.x, last.y);
          ctx.beginPath();
          ctx.arc(end.sx, end.sy, 6, 0, Math.PI * 2);
          ctx.fillStyle = '#38bdf8';
          ctx.fill();
          ctx.strokeStyle = '#0b0e14';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }

      // Draw Event Pins
      const projected: ProjectedEvent[] = [];
      for (const ev of events) {
        if (!Number.isFinite(ev.x) || !Number.isFinite(ev.y)) continue;
        const { sx, sy } = toScreen(ev.x, ev.y);
        projected.push({ sx, sy, event: ev });

        if (ev.type === 'kill') {
          ctx.beginPath();
          ctx.arc(sx, sy, 8, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(16, 185, 129, 0.25)';
          ctx.fill();
          ctx.beginPath();
          ctx.arc(sx, sy, 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#10b981';
          ctx.fill();
          ctx.strokeStyle = '#fde68a';
          ctx.lineWidth = 1.6;
          ctx.stroke();
        } else if (ev.type === 'death') {
          ctx.beginPath();
          ctx.arc(sx, sy, 9.5, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
          ctx.fill();
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.4;
          const r = 5;
          ctx.beginPath();
          ctx.moveTo(sx - r, sy - r);
          ctx.lineTo(sx + r, sy + r);
          ctx.moveTo(sx + r, sy - r);
          ctx.lineTo(sx - r, sy + r);
          ctx.stroke();
        } else if (ev.type === 'bad_strafe') {
          // Orange-red warning diamond
          const r = 6.5;
          ctx.beginPath();
          ctx.moveTo(sx, sy - r);
          ctx.lineTo(sx + r, sy);
          ctx.lineTo(sx, sy + r);
          ctx.lineTo(sx - r, sy);
          ctx.closePath();
          ctx.fillStyle = '#f97316';
          ctx.fill();
          ctx.strokeStyle = '#fef2f2';
          ctx.lineWidth = 1.3;
          ctx.stroke();
        } else {
          // first_contact (blue ring)
          ctx.beginPath();
          ctx.arc(sx, sy, 6, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
          ctx.fill();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
      }

      projectedEventsRef.current = projected;
      ctx.restore();
    };

    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(container);
    return () => ro.disconnect();
  }, [mapName, roundNum, bounds, path, events]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    let best: ProjectedEvent | null = null;
    let bestDist = 16;
    for (const item of projectedEventsRef.current) {
      const d = Math.hypot(item.sx - mx, item.sy - my);
      if (d < bestDist) {
        bestDist = d;
        best = item;
      }
    }
    setHovered(best);
  };

  const handleClick = () => {
    if (hovered && onClickEventTick) {
      onClickEventTick(hovered.event.tick, hovered.event.label);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative w-full h-[360px] xl:h-[420px] rounded-xl bg-[#090c12] border border-slate-800 overflow-hidden select-none"
    >
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHovered(null)}
        onClick={handleClick}
        className={`block w-full h-full ${hovered ? 'cursor-pointer' : 'cursor-default'}`}
      />

      {/* Mode Legend (Top-Left) */}
      <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-[#0b0e14]/88 border border-slate-800 text-[10px] text-slate-300 pointer-events-none">
        {Object.entries(MODE_COLORS).map(([k, v]) => (
          <span key={k} className="inline-flex items-center gap-1">
            <span
              className="w-2.5 h-1 rounded-full"
              style={{ backgroundColor: v.color }}
            />
            {v.label}
          </span>
        ))}
      </div>

      {/* Event Legend (Bottom-Left) */}
      <div className="absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-2.5 px-2.5 py-1 rounded-lg bg-[#0b0e14]/88 border border-slate-800 text-[10px] text-slate-400 pointer-events-none">
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full bg-emerald-500 border border-amber-200" /> 击杀
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="text-red-400 font-black">×</span> 阵亡
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rotate-45 bg-orange-500 inline-block" /> 移动开枪失误
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2 h-2 rounded-full border border-sky-400" /> 首次接敌
        </span>
      </div>

      {/* Hover Tooltip */}
      {hovered && (
        <div
          style={{
            left: Math.min(Math.max(12, hovered.sx + 12), 260),
            top: Math.max(12, hovered.sy - 46),
          }}
          className="absolute z-20 px-2.5 py-1.5 rounded-lg bg-[#121722]/95 border border-amber-500/50 shadow-xl text-[11px] pointer-events-none max-w-[240px]"
        >
          <div className="font-bold text-slate-100">{hovered.event.label}</div>
          <div className="text-[10px] font-mono-num text-amber-300 mt-0.5">
            Tick {hovered.event.tick}
            {hovered.event.quality ? ` · ${hovered.event.quality}` : ''}
            {onClickEventTick ? ' (点击复制跳转)' : ''}
          </div>
        </div>
      )}

      {path.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500 pointer-events-none">
          本回合暂无有效移动轨迹采样
        </div>
      )}
    </div>
  );
};
