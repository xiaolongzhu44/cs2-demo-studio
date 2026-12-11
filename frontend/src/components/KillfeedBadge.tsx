import React from 'react';
import { Crosshair, Cloud, EyeOff, Wind, BrickWall } from 'lucide-react';
import type { KillEvent } from '../types';
import { formatWeaponName, normalizeTeam } from '../utils/format';

interface KillfeedRowProps {
  kill: KillEvent;
  highlightPlayer?: string;
  compact?: boolean;
}

export const KillfeedRow: React.FC<KillfeedRowProps> = ({
  kill,
  highlightPlayer,
  compact = false,
}) => {
  const atkTeam = normalizeTeam(kill.attacker_team);
  const vicTeam = normalizeTeam(kill.victim_team);

  const atkColor =
    atkTeam === 'CT'
      ? 'text-[#38bdf8]'
      : atkTeam === 'T'
        ? 'text-[#fb923c]'
        : 'text-amber-300';
  const vicColor =
    vicTeam === 'CT'
      ? 'text-[#38bdf8]'
      : vicTeam === 'T'
        ? 'text-[#fb923c]'
        : 'text-slate-300';

  const isFeatured =
    highlightPlayer &&
    kill.attacker?.toLowerCase() === highlightPlayer.toLowerCase();

  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded border transition-colors ${
        isFeatured
          ? 'bg-[#0b0e14]/90 border-red-500/60 shadow-[0_0_8px_rgba(239,68,68,0.2)]'
          : 'bg-[#0b0e14]/80 border-slate-700/60'
      } ${compact ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'}`}
    >
      {kill.blind && (
        <span title="致盲击杀" className="text-amber-200 flex items-center">
          <EyeOff className="w-3 h-3" />
        </span>
      )}
      <span className={`font-semibold truncate max-w-[110px] ${atkColor}`}>
        {kill.attacker || 'Unknown'}
      </span>

      <span className="px-1.5 py-0.2 rounded bg-slate-800/90 text-slate-200 font-mono-num text-[10px] tracking-tight border border-slate-700/70">
        {formatWeaponName(kill.weapon)}
      </span>

      {/* Modifier icons */}
      <span className="inline-flex items-center gap-0.5">
        {kill.noscope && (
          <span
            title="盲狙 No-Scope"
            className="px-1 rounded bg-amber-500/20 text-amber-300 text-[9px] font-bold border border-amber-500/40"
          >
            NS
          </span>
        )}
        {kill.airshot && (
          <span title="空中击杀 Airshot" className="text-cyan-300 flex items-center">
            <Wind className="w-3 h-3" />
          </span>
        )}
        {kill.thrusmoke && (
          <span title="穿烟击杀 Through Smoke" className="text-slate-300 flex items-center">
            <Cloud className="w-3 h-3" />
          </span>
        )}
        {kill.wallbang && (
          <span title="穿墙击杀 Wallbang" className="text-orange-300 flex items-center">
            <BrickWall className="w-3 h-3" />
          </span>
        )}
        {kill.headshot && (
          <span title="爆头击杀 Headshot" className="text-red-400 flex items-center">
            <Crosshair className="w-3.5 h-3.5" />
          </span>
        )}
      </span>

      <span className={`font-medium truncate max-w-[110px] ${vicColor}`}>
        {kill.victim || 'Enemy'}
      </span>
    </div>
  );
};
