import type { Layout } from './track.ts';
import type { Terrain } from './terrain.ts';
import { KART_LIMITS, RULE_SETS } from './rules.ts';

// Links carry corners to the nearest metre, so edits are kept to the metre too.
export function snap(l: Layout) { for (const c of l.corners) { c.x = Math.round(c.x); c.y = Math.round(c.y); } return l; }

// Compact, link-safe text for a layout. Anything malformed or off the map is rejected.
export function encodeLayout(l: Layout): string {
  const data: unknown[] = [l.kind === 'kart' ? 3 : 2, l.name, l.width, l.dig, l.grade, l.corners.map((c) => [Math.round(c.x), Math.round(c.y), c.r, c.bank, c.dz, ...(c.surf ? [c.surf === 'gravel' ? 1 : 2] : [])]), l.stands, ...(l.kind === 'kart' ? [l.rules ?? 'fia3'] : l.pit ? [l.pit] : [])];
  return btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(data)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function decodeLayout(text: string, terrain: Pick<Terrain, 'inside'>): Layout | null {
  if (!text || text.length > 8000) return null;
  try {
    const raw = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
    const d = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt(0))));
    const num = (v: unknown, a: number, b: number) => { if (typeof v !== 'number' || !Number.isFinite(v)) throw new Error('bad number'); return Math.min(b, Math.max(a, v)); };
    if (!Array.isArray(d) || ![1, 2, 3].includes(d[0]) || !Array.isArray(d[5]) || d[5].length < 4 || d[5].length > 60) return null;
    // Version 3 is a kart track. Its tighter and narrower limits apply to karts only.
    const kart = d[0] === 3, set = RULE_SETS.find((r) => r.id === d[7])?.id ?? 'fia3';
    const pit = ['left', 'right', 'none'].includes(d[7]) ? { pit: d[7] as Layout['pit'] } : {};
    const corners = d[5].map((c: unknown[]) => ({ x: num(c[0], -1e5, 1e5), y: num(c[1], -1e5, 1e5), r: num(c[2], kart ? KART_LIMITS.radius[0] : 14, 400), bank: num(c[3], 0, 14), dz: num(c[4], -25, 25), ...(c[5] === 1 ? { surf: 'gravel' as const } : c[5] === 2 ? { surf: 'asphalt' as const } : {}) }));
    if (!corners.every((c) => terrain.inside(c.x, c.y, 50))) return null;
    return { name: String(d[1]).slice(0, 60), width: kart ? num(d[2], ...KART_LIMITS.width) : num(d[2], 10, 20), dig: num(d[3], 0, 60), grade: num(d[4], kart ? KART_LIMITS.grade[0] : 5, 20), stands: d[0] === 1 ? 7 : Math.round(num(d[6], 0, 14)), ...pit, ...(kart ? { kind: 'kart' as const, rules: set } : {}), corners };
  } catch { return null; }
}
