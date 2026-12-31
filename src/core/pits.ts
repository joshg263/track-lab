import type { Track } from './track.ts';

// Pit lane and paddock beside the start straight. From FIA Appendix O (2026), as guidance: a pit lane at
// least 12 m wide next to the starting straight, divided from it by a pit wall and signalling platform.
// Everything else here (ramp lengths, garage and paddock sizes) is our own allowance.
export const PIT = { verge: 3.4, wall: 0.4, platform: 1.8, lane: 12, garage: 17, rampIn: 105, rampOut: 115, limit: 80 / 3.6, team: 22 };
export type PitChoice = 'left' | 'right' | 'none';
export interface Pit {
  side: 1 | -1; depth: number;           // depth of the whole complex beyond the road edge
  from: number; to: number;              // metres before (-) and after (+) the start line
  boxFrom: number; boxTo: number; teams: number;
  centre: Float64Array; width: Float64Array; // lane centre and width per station; width 0 where there is no lane
  wall: Uint8Array; wallAt: number;
  edge: Float64Array;                    // where the side barrier goes, 0 where the pits don't set it
  flat: Float64Array;                    // how far level ground has to reach
}
const mod = (i: number, n: number) => ((i % n) + n) % n;
const ease = (u: number) => { const t = Math.min(1, Math.max(0, u)); return t * t * (3 - 2 * t); };
export const signed = (t: { ds: number; length: number }, i: number) => { const s = i * t.ds; return s > t.length / 2 ? s - t.length : s; };

type Base = Pick<Track, 'n' | 'ds' | 'length' | 'half' | 'x' | 'y' | 'tx' | 'ty' | 'k'>;
export function planPit(t: Base, inside: (x: number, y: number) => boolean, choice?: PitChoice): Pit | null {
  if (choice === 'none') return null;
  const { n, ds, half } = t, reach = (dir: number, max: number) => { let m = 0; while (m < max && Math.abs(t.k[mod(Math.round((dir * (m + 25)) / ds), n)]) < 1 / 1200) m += ds; return m; };
  let back = reach(-1, 420), ahead = reach(1, 420);
  const spare = PIT.rampIn + PIT.rampOut, box = Math.min(11 * PIT.team + 14, back + ahead - spare);
  if (box < 6 * PIT.team) return null;
  // Slide the boxes so both ramps fit, as near the line as possible.
  const mid = Math.min(ahead - PIT.rampOut - box / 2, Math.max(-back + PIT.rampIn + box / 2, 0));
  const boxFrom = mid - box / 2, boxTo = mid + box / 2, from = boxFrom - PIT.rampIn, to = boxTo + PIT.rampOut;
  let area = 0; for (let i = 0; i < n; i++) { const j = (i + 1) % n; area += t.x[i] * t.y[j] - t.x[j] * t.y[i]; }
  const inner = area > 0 ? 1 : -1;
  const fits = (side: number, depth: number) => {
    for (let m = boxFrom - 10; m <= boxTo + 10; m += 20) {
      const i = mod(Math.round(m / ds), n);
      for (let d = 20; ; d += 14) {
        const l = (half + Math.min(d, depth)) * side, x = t.x[i] - t.ty[i] * l, y = t.y[i] + t.tx[i] * l;
        if (!inside(x, y)) return false;
        for (let j = 0; j < n; j += 6) { const s = signed(t, j); if (s > from - 40 && s < to + 40) continue; if (Math.hypot(t.x[j] - x, t.y[j] - y) < half + 34) return false; }
        if (d >= depth) break;
      }
    }
    return true;
  };
  const sides = choice ? [choice === 'left' ? 1 : -1] : [inner, -inner];
  let side = 0, depth = 0;
  for (const s of sides) { for (const d of [86, 60]) if (!side && fits(s, d)) { side = s; depth = d; } }
  for (const s of sides) if (!side && fits(s, 38)) { side = s; depth = 38; }
  if (!side) return null;

  const wallAt = half + PIT.verge, laneIn = wallAt + PIT.wall + PIT.platform, mainC = laneIn + PIT.lane / 2;
  const centre = new Float64Array(n), width = new Float64Array(n), edge = new Float64Array(n), flat = new Float64Array(n), wall = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const s = signed(t, i);
    if (s >= from && s <= to) {
      const u = ease(Math.min((s - from) / (PIT.rampIn - 12), (to - s) / (PIT.rampOut - 12)));
      width[i] = 5 + (PIT.lane - 5) * ease((u - 0.55) / 0.45);
      centre[i] = half - 2.4 + (mainC - half + 2.4) * u;
      wall[i] = +(centre[i] - width[i] / 2 > wallAt + PIT.wall + 0.6);
      edge[i] = Math.max(half + 5, centre[i] + width[i] / 2 + (s > boxFrom && s < boxTo ? 0.4 : 2));
    }
    const past = Math.max(boxFrom - s, s - boxTo, 0);
    if (past < 90) flat[i] = Math.max(0, half + depth + 3 - Math.max(0, past - 14) * 1.1);
  }
  return { side: side as 1 | -1, depth, from, to, boxFrom, boxTo, teams: Math.min(11, Math.floor((box - 14) / PIT.team)), centre, width, wall, wallAt, edge, flat };
}
export const inLane = (p: Pit | null, i: number, l: number) => !!p && p.width[i] > 0 && Math.abs(l * p.side - p.centre[i]) < p.width[i] / 2;
