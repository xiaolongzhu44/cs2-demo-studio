import React from 'react';
import type { ReviewDimensionScores } from '../types';

interface SkillRadarChartProps {
  scores: ReviewDimensionScores;
}

const AXES: { key: keyof ReviewDimensionScores; label: string }[] = [
  { key: 'positioning', label: '选位站位' },
  { key: 'routing', label: '走位路线' },
  { key: 'movement', label: '移动静步' },
  { key: 'shooting', label: '开枪质量' },
  { key: 'counter_strafe', label: '急停控制' },
];

export const SkillRadarChart: React.FC<SkillRadarChartProps> = ({ scores }) => {
  const width = 330;
  const height = 264;
  const cx = width / 2;
  const cy = height / 2 + 6;
  const maxR = 78;
  const rings = [20, 40, 60, 80, 100];

  const pointAt = (index: number, value: number) => {
    const angle = -Math.PI / 2 + (index * Math.PI * 2) / AXES.length;
    const r = (Math.max(0, Math.min(100, value)) / 100) * maxR;
    return {
      x: cx + r * Math.cos(angle),
      y: cy + r * Math.sin(angle),
    };
  };

  const ringPolygon = (pct: number) =>
    AXES.map((_, idx) => {
      const p = pointAt(idx, pct);
      return `${p.x.toFixed(1)},${p.y.toFixed(1)}`;
    }).join(' ');

  const dataPoints = AXES.map((axis, idx) => {
    const val = Number.isFinite(scores[axis.key]) ? scores[axis.key] : 0;
    return {
      ...axis,
      val: Math.round(val),
      ...pointAt(idx, val),
    };
  });

  const dataPolygon = dataPoints
    .map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    .join(' ');

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className="w-full max-w-[310px] h-auto mx-auto select-none overflow-visible"
      aria-label="五维能力雷达图"
    >
      <defs>
        <radialGradient id="reviewRadarFill" cx="50%" cy="50%" r="55%">
          <stop offset="0%" stopColor="#f59e0b" stopOpacity="0.48" />
          <stop offset="100%" stopColor="#f59e0b" stopOpacity="0.14" />
        </radialGradient>
      </defs>

      {/* Concentric pentagon grid */}
      {rings.map((pct) => (
        <polygon
          key={pct}
          points={ringPolygon(pct)}
          fill={pct === 100 ? 'rgba(11, 14, 20, 0.55)' : 'none'}
          stroke={pct === 100 ? 'rgba(148, 163, 184, 0.25)' : 'rgba(148, 163, 184, 0.12)'}
          strokeWidth={pct === 100 ? 1.2 : 1}
        />
      ))}

      {/* Axis spokes */}
      {AXES.map((axis, idx) => {
        const edge = pointAt(idx, 100);
        return (
          <line
            key={axis.key}
            x1={cx}
            y1={cy}
            x2={edge.x}
            y2={edge.y}
            stroke="rgba(148, 163, 184, 0.16)"
            strokeWidth={1}
          />
        );
      })}

      {/* Filled data polygon */}
      <polygon
        points={dataPolygon}
        fill="url(#reviewRadarFill)"
        stroke="#f59e0b"
        strokeWidth={2}
        strokeLinejoin="round"
      />

      {/* Vertex dots */}
      {dataPoints.map((p) => (
        <circle
          key={p.key}
          cx={p.x}
          cy={p.y}
          r={3.5}
          fill="#fbbf24"
          stroke="#0b0e14"
          strokeWidth={1.5}
        />
      ))}

      {/* Axis labels + numeric values */}
      {dataPoints.map((p, idx) => {
        const angle = -Math.PI / 2 + (idx * Math.PI * 2) / AXES.length;
        const labelR = maxR + 20;
        const lx = cx + labelR * Math.cos(angle);
        const ly = cy + labelR * Math.sin(angle);
        const textAnchor =
          Math.abs(Math.cos(angle)) < 0.2
            ? 'middle'
            : Math.cos(angle) > 0
              ? 'start'
              : 'end';
        const scoreColor =
          p.val >= 80 ? '#34d399' : p.val >= 65 ? '#fbbf24' : '#f87171';

        return (
          <g key={`lbl-${p.key}`} transform={`translate(${lx.toFixed(1)}, ${ly.toFixed(1)})`}>
            <text
              textAnchor={textAnchor}
              dominantBaseline="central"
              y={-6}
              fill="#cbd5e1"
              fontSize="10.5"
              fontWeight="600"
            >
              {p.label}
            </text>
            <text
              textAnchor={textAnchor}
              dominantBaseline="central"
              y={8}
              fill={scoreColor}
              fontSize="11"
              fontWeight="800"
              fontFamily="JetBrains Mono, Consolas, monospace"
            >
              {p.val}
            </text>
          </g>
        );
      })}
    </svg>
  );
};
