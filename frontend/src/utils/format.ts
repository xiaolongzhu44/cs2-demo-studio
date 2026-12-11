export function formatBytes(bytes: number | undefined | null): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val >= 100 ? val.toFixed(0) : val >= 10 ? val.toFixed(1) : val.toFixed(2)} ${units[i]}`;
}

export function formatDuration(sec: number | undefined | null): string {
  if (!sec || sec < 0 || !Number.isFinite(sec)) return '00:00';
  const total = Math.round(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatShortSec(sec: number | undefined | null): string {
  if (!sec || sec <= 0 || !Number.isFinite(sec)) return '0.0s';
  if (sec >= 60) {
    return formatDuration(sec);
  }
  return `${sec.toFixed(1)}s`;
}

export function formatDate(mtime: number | string | undefined | null): string {
  if (!mtime) return '-';
  let date: Date;
  if (typeof mtime === 'number') {
    // Handle both unix seconds and milliseconds
    date = new Date(mtime < 1e12 ? mtime * 1000 : mtime);
  } else {
    date = new Date(mtime);
  }
  if (Number.isNaN(date.getTime())) return String(mtime);
  const y = date.getFullYear();
  const mo = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const h = String(date.getHours()).padStart(2, '0');
  const mi = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${mo}-${d} ${h}:${mi}`;
}

export interface MapMeta {
  code: string;
  cnName: string;
  accent: string;
  bgClass: string;
  borderClass: string;
  textClass: string;
}

export const KNOWN_MAPS: MapMeta[] = [
  { code: 'de_mirage', cnName: '荒漠迷城', accent: '#f59e0b', bgClass: 'bg-amber-500/15', borderClass: 'border-amber-500/35', textClass: 'text-amber-300' },
  { code: 'de_inferno', cnName: '炼狱小镇', accent: '#f97316', bgClass: 'bg-orange-500/15', borderClass: 'border-orange-500/35', textClass: 'text-orange-300' },
  { code: 'de_dust2', cnName: '炙热沙城 II', accent: '#eab308', bgClass: 'bg-yellow-500/15', borderClass: 'border-yellow-500/35', textClass: 'text-yellow-300' },
  { code: 'de_nuke', cnName: '核子危机', accent: '#38bdf8', bgClass: 'bg-sky-500/15', borderClass: 'border-sky-500/35', textClass: 'text-sky-300' },
  { code: 'de_ancient', cnName: '远古遗迹', accent: '#10b981', bgClass: 'bg-emerald-500/15', borderClass: 'border-emerald-500/35', textClass: 'text-emerald-300' },
  { code: 'de_anubis', cnName: '阿努比斯', accent: '#d97706', bgClass: 'bg-amber-600/15', borderClass: 'border-amber-600/35', textClass: 'text-amber-200' },
  { code: 'de_overpass', cnName: '死亡游乐园', accent: '#6366f1', bgClass: 'bg-indigo-500/15', borderClass: 'border-indigo-500/35', textClass: 'text-indigo-300' },
  { code: 'de_vertigo', cnName: '殒命大厦', accent: '#06b6d4', bgClass: 'bg-cyan-500/15', borderClass: 'border-cyan-500/35', textClass: 'text-cyan-300' },
  { code: 'de_train', cnName: '列车停放站', accent: '#94a3b8', bgClass: 'bg-slate-500/15', borderClass: 'border-slate-500/35', textClass: 'text-slate-300' },
  { code: 'de_cache', cnName: '死城之谜', accent: '#22c55e', bgClass: 'bg-green-500/15', borderClass: 'border-green-500/35', textClass: 'text-green-300' },
  { code: 'cs_office', cnName: '办公室', accent: '#60a5fa', bgClass: 'bg-blue-500/15', borderClass: 'border-blue-500/35', textClass: 'text-blue-300' },
];

export function getMapMeta(mapName: string | undefined | null): MapMeta {
  const normalized = (mapName || '').trim().toLowerCase();
  const found = KNOWN_MAPS.find((m) => m.code === normalized || normalized.includes(m.code.replace('de_', '')));
  if (found) return found;
  return {
    code: mapName || 'unknown',
    cnName: mapName ? mapName.replace(/^de_/, '') : '未知地图',
    accent: '#94a3b8',
    bgClass: 'bg-slate-700/30',
    borderClass: 'border-slate-600/40',
    textClass: 'text-slate-300',
  };
}

export function normalizeTeam(team: string | number | undefined | null): 'CT' | 'T' | 'SPEC' {
  const s = String(team ?? '').trim().toUpperCase();
  if (s === 'CT' || s === '3' || s === 'COUNTERTERRORIST' || s === 'COUNTER-TERRORIST') return 'CT';
  if (s === 'T' || s === '2' || s === 'TERRORIST') return 'T';
  return 'SPEC';
}

export function formatWeaponName(weapon: string | undefined | null): string {
  if (!weapon) return 'Unknown';
  const w = weapon.replace(/^weapon_/i, '').toLowerCase();
  const map: Record<string, string> = {
    ak47: 'AK-47',
    m4a1_silencer: 'M4A1-S',
    m4a1: 'M4A4',
    awp: 'AWP',
    deagle: 'Deagle',
    usp_silencer: 'USP-S',
    glock: 'Glock-18',
    ssg08: 'SSG 08',
    sg556: 'SG 553',
    aug: 'AUG',
    famas: 'FAMAS',
    galilar: 'Galil AR',
    mp9: 'MP9',
    mac10: 'MAC-10',
    ump45: 'UMP-45',
    p90: 'P90',
    p250: 'P250',
    fiveseven: 'Five-SeveN',
    tec9: 'Tec-9',
    cz75a: 'CZ75-Auto',
    elite: 'Dualies',
    hkp2000: 'P2000',
    revolver: 'R8',
    xm1014: 'XM1014',
    mag7: 'MAG-7',
    nova: 'Nova',
    hegrenade: 'HE',
    inferno: 'Molotov',
    knife: 'Knife',
    knife_t: 'Knife',
    taser: 'Zeus',
  };
  return map[w] || w.toUpperCase();
}

export function buildCs2JumpCommand(demoPath: string, startTick: number, playerName?: string): string {
  const safePath = demoPath.replace(/\\/g, '/');
  const tick = Math.max(0, Math.floor(startTick || 0));
  const specPart = playerName ? `; spec_player "${playerName}"` : '';
  return `playdemo "${safePath}"; demo_gototick ${tick}${specPart}`;
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.style.position = 'fixed';
    el.style.left = '-9999px';
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function downloadTextFile(filename: string, content: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function getScoreTier(score: number): {
  label: string;
  badgeClass: string;
  glowClass: string;
} {
  if (score >= 88) {
    return {
      label: '神级',
      badgeClass: 'bg-red-500/20 text-red-300 border-red-500/50',
      glowClass: 'shadow-[0_0_15px_rgba(239,68,68,0.28)]',
    };
  }
  if (score >= 70) {
    return {
      label: '高燃',
      badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/50',
      glowClass: 'shadow-[0_0_12px_rgba(245,158,11,0.22)]',
    };
  }
  if (score >= 50) {
    return {
      label: '精彩',
      badgeClass: 'bg-sky-500/20 text-sky-300 border-sky-500/45',
      glowClass: '',
    };
  }
  return {
    label: '片段',
    badgeClass: 'bg-slate-600/25 text-slate-300 border-slate-500/40',
    glowClass: '',
  };
}

export function formatEngineLabel(engine: string | undefined | null): string {
  const e = (engine || '').trim().toLowerCase();
  if (e === 'source2' || e.includes('source 2') || e.includes('cs2')) return 'CS2 Source 2';
  if (e === 'source1' || e.includes('source 1') || e.includes('csgo')) return 'Source 1';
  return engine || '未知引擎';
}

export function formatCategoryLabel(category: string): string {
  const upper = (category || '').toUpperCase();
  if (upper.includes('5K') || upper.includes('ACE')) return '五杀 ACE';
  if (upper.includes('4K')) return '四杀 4K';
  if (upper.includes('3K')) return '三杀 3K';
  if (upper.includes('CLUTCH')) return '残局 CLUTCH';
  if (upper.includes('STYLE') || upper.includes('TRICK')) return '花式击杀';
  return category || '高光';
}

export function formatTagLabel(tag: string): string {
  const lower = tag.toLowerCase();
  const map: Record<string, string> = {
    ace: '五杀 ACE',
    '5k': '五杀 ACE',
    '4k': '四杀 4K',
    '3k': '三杀 3K',
    clutch: '残局',
    '1v1': '1v1 残局',
    '1v2': '1v2 残局',
    '1v3': '1v3 残局',
    '1v4': '1v4 残局',
    '1v5': '1v5 逆天残局',
    noscope: '盲狙',
    thrusmoke: '穿烟',
    smoke: '穿烟',
    wallbang: '穿墙',
    blind: '致盲击杀',
    flash: '致盲击杀',
    airshot: '空中击杀',
    headshot: '爆头',
    all_hs: '全爆头',
    deagle: '沙鹰秀',
    awp: '狙击秀',
    fast: '极速刷屏',
  };
  return map[lower] || tag;
}
