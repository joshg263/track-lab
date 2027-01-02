import { fitProfile } from './vertical_profile.js';
import { racingLine } from './line.ts';
import { smooth } from './smooth.ts';
import { placeKerbs } from './kerbs.ts';
import { inLane, planPit, type Pit, type PitChoice } from './pits.ts';
export { smooth };
import { vehicleOf, type Kind, type Vehicle } from './vehicle.ts';
import type { RuleSet } from './rules.ts';
import { FALL_MAX, RISE_MAX, STRIP, runoffFigures, sizeRunoff, type CornerRunoff, type RunoffSide, type Surface } from './runoff.ts';

// A corner is where two straights would meet, plus how it is rounded off.
export interface Corner { x: number; y: number; r: number; bank: number; dz: number; surf?: Surface }
export interface Layout { name: string; width: number; dig: number; grade: number; stands: number; pit?: PitChoice; kind?: Kind; rules?: RuleSet; corners: Corner[] }
export type Ground = (x: number, y: number) => number;

export const KERB = 1.3;
export const BATTER = 0.7;      // side slope of cuttings and embankments
export const BATTER_REACH = 60; // how far a cutting may run beyond the flat ground
export const SERVICE = 6;       // flat strip behind the barrier

export interface CornerInfo { index: number; s: number; radius: number; speed: number; left: boolean }
export interface Track {
  spec: Vehicle;                            // what the track is for
  n: number; ds: number; length: number; half: number;
  x: Float64Array; y: Float64Array; z: Float64Array; terrain: Float64Array;
  tx: Float64Array; ty: Float64Array;      // unit tangent; left normal is (-ty, tx)
  k: Float64Array; kv: Float64Array; grade: Float64Array; camber: Float64Array;
  barL: Float64Array; barR: Float64Array;  // barrier distance from the centreline
  flatL: Float64Array; flatR: Float64Array; // level ground each side
  kerbL: Uint8Array; kerbR: Uint8Array;
  pit: Pit | null;
  runoff: { left: RunoffSide; right: RunoffSide; corners: CornerRunoff[] } | null;
  line: Float64Array; lineK: Float64Array; speed: Float64Array; speedAt: Float64Array;
  lapTime: number; topSpeed: number;
  corners: CornerInfo[]; vertexS: number[]; vertexR: number[];
  cut: number; fill: number; maxCut: number; maxFill: number; climb: number; maxGrade: number;
  profileOk: boolean; crossing: [number, number] | null;
}

const mod = (i: number, n: number) => ((i % n) + n) % n;

// Straights joined by arcs. Radii shrink when two corners would run into each other.
function centreline(cs: Corner[]) {
  const n = cs.length;
  const edge = cs.map((c, i) => {
    const d = cs[(i + 1) % n];
    const len = Math.max(0.01, Math.hypot(d.x - c.x, d.y - c.y));
    return { len, x: (d.x - c.x) / len, y: (d.y - c.y) / len };
  });
  const turn = cs.map((_, i) => {
    const a = edge[mod(i - 1, n)], b = edge[i];
    return Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
  });
  const tanHalf = turn.map((t) => Math.tan(Math.min(Math.abs(t), 2.85) / 2));
  const want = cs.map((c, i) => c.r * tanHalf[i]);
  const cutBack = want.map((t, i) => {
    const prev = edge[mod(i - 1, n)].len / Math.max(1e-6, t + want[mod(i - 1, n)]);
    const next = edge[i].len / Math.max(1e-6, t + want[(i + 1) % n]);
    return t * Math.min(1, prev * 0.97, next * 0.97);
  });
  const pts: { x: number; y: number }[] = [];
  const apex: number[] = [], radius: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = edge[mod(i - 1, n)], b = edge[i], t = cutBack[i];
    const r = tanHalf[i] > 1e-4 ? t / tanHalf[i] : 1e5;
    radius.push(r);
    const sx = cs[i].x - a.x * t, sy = cs[i].y - a.y * t;
    const sign = Math.sign(turn[i]) || 1;
    const cx = sx - a.y * r * sign, cy = sy + a.x * r * sign;
    const steps = Math.max(1, Math.ceil((r * Math.abs(turn[i])) / 1.5));
    for (let k = 0; k <= steps; k++) {
      if (k === steps >> 1) apex.push(pts.length);
      const q = (turn[i] * k) / steps, c = Math.cos(q), s = Math.sin(q);
      const ox = sx - cx, oy = sy - cy;
      pts.push(Math.abs(turn[i]) < 1e-4 ? { x: cs[i].x, y: cs[i].y } : { x: cx + ox * c - oy * s, y: cy + ox * s + oy * c });
    }
    const end = pts[pts.length - 1];
    const next = cs[(i + 1) % n], tn = cutBack[(i + 1) % n];
    const gx = next.x - b.x * tn - end.x, gy = next.y - b.y * tn - end.y;
    const len = Math.hypot(gx, gy), m = Math.floor(len / 1.5);
    for (let k = 1; k < m; k++) pts.push({ x: end.x + (gx * k) / m, y: end.y + (gy * k) / m });
  }
  return { pts, apex, radius };
}

function resample(px: Float64Array, py: Float64Array, spacing: number) {
  const m = px.length, acc = new Float64Array(m + 1);
  for (let i = 0; i < m; i++) acc[i + 1] = acc[i] + Math.hypot(px[(i + 1) % m] - px[i], py[(i + 1) % m] - py[i]);
  const length = acc[m], n = Math.max(80, Math.round(length / spacing)), ds = length / n;
  const x = new Float64Array(n), y = new Float64Array(n);
  let j = 0;
  for (let i = 0; i < n; i++) {
    const s = i * ds;
    while (j < m - 1 && acc[j + 1] <= s) j++;
    const u = (s - acc[j]) / Math.max(1e-9, acc[j + 1] - acc[j]);
    x[i] = px[j] + (px[(j + 1) % m] - px[j]) * u;
    y[i] = py[j] + (py[(j + 1) % m] - py[j]) * u;
  }
  return { x, y, n, ds, length, acc };
}

function pathCurvature(x: Float64Array, y: Float64Array, span: number) {
  const n = x.length, k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = mod(i - span, n), b = mod(i + span, n);
    const ux = x[i] - x[a], uy = y[i] - y[a], vx = x[b] - x[i], vy = y[b] - y[i];
    k[i] = (2 * Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) / (Math.hypot(ux, uy) + Math.hypot(vx, vy));
  }
  return k;
}

// Grid lookup so neighbour searches stay cheap.
export class StationGrid {
  private cells = new Map<number, number[]>();
  readonly size: number;
  constructor(x: Float64Array, y: Float64Array, size: number, stride = 1) {
    this.size = size;
    for (let i = 0; i < x.length; i += stride) {
      const key = this.key(Math.floor(x[i] / size), Math.floor(y[i] / size));
      const c = this.cells.get(key);
      if (c) c.push(i); else this.cells.set(key, [i]);
    }
  }
  private key(a: number, b: number) { return (a + 5000) * 20000 + (b + 5000); }
  near(x: number, y: number, radius: number, out: number[] = []): number[] {
    out.length = 0;
    const s = this.size;
    for (let a = Math.floor((x - radius) / s); a <= Math.floor((x + radius) / s); a++)
      for (let b = Math.floor((y - radius) / s); b <= Math.floor((y + radius) / s); b++) {
        const c = this.cells.get(this.key(a, b));
        if (c) for (const i of c) out.push(i);
      }
    return out;
  }
}

function findCrossing(x: Float64Array, y: Float64Array): [number, number] | null {
  const n = x.length, st = 4, m = Math.floor(n / st);
  for (let i = 0; i < m; i++) {
    const a = i * st, b = ((i + 1) % m) * st;
    for (let j = i + 2; j < m; j++) {
      if (i === 0 && j === m - 1) continue;
      const c = j * st, d = ((j + 1) % m) * st;
      if (Math.abs(x[a] - x[c]) > 20 || Math.abs(y[a] - y[c]) > 20) continue;
      const o = (p: number, q: number, r: number) => (x[q] - x[p]) * (y[r] - y[p]) - (y[q] - y[p]) * (x[r] - x[p]);
      if (o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0) return [x[a], y[a]];
    }
  }
  return null;
}

export function buildTrack(layout: Layout, ground: Ground, quick = false, inside: (x: number, y: number) => boolean = () => true): Track {
  const spec = vehicleOf(layout.kind), spacing = spec.spacing;
  const raw = centreline(layout.corners);
  const m = raw.pts.length;
  // Even spacing first, so smoothing (the easement into each corner) is even too.
  const first = resample(Float64Array.from(raw.pts, (p) => p.x), Float64Array.from(raw.pts, (p) => p.y), spacing);
  let apexS = raw.apex.map((i) => first.acc[Math.min(i, m)]);
  const sm = resample(smooth(first.x, 3.2), smooth(first.y, 3.2), spacing);
  const { n, ds, length } = sm;
  apexS = apexS.map((s) => (s / first.length) * length);

  // Start line: middle of the longest straight.
  const order = apexS.map((s, i) => ({ s, i }));
  let bestGap = -1, startS = 0;
  order.forEach((o, i) => {
    const nx = order[(i + 1) % order.length];
    const reach = (q: number) => Math.min(raw.radius[q], 400) * 0.5;
    const gap = mod(nx.s - o.s, length) - reach(o.i) - reach(nx.i);
    if (gap > bestGap) { bestGap = gap; startS = mod(o.s + mod(nx.s - o.s, length) * spec.startAt, length); }
  });
  const shift = Math.round(startS / ds) % n;
  const roll = (a: Float64Array) => Float64Array.from(a, (_, i) => a[(i + shift) % n]);
  const x = roll(sm.x), y = roll(sm.y);
  const vertexS = apexS.map((s) => mod(s - shift * ds, length));

  const tx = new Float64Array(n), ty = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = mod(i - 1, n), b = (i + 1) % n;
    const dx = x[b] - x[a], dy = y[b] - y[a], l = Math.hypot(dx, dy) || 1;
    tx[i] = dx / l; ty[i] = dy / l;
  }
  const k = smooth(pathCurvature(x, y, 3), 2);

  // Per-corner settings eased along the lap.
  const byS = vertexS.map((s, i) => ({ s, i })).sort((a, b) => a.s - b.s);
  const eased = (pick: (c: Corner) => number) => {
    const out = new Float64Array(n), c = layout.corners;
    if (c.every((q) => !pick(q))) return out;
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = i * ds;
      while (j < byS.length && byS[j].s <= s) j++;
      const a = byS[mod(j - 1, byS.length)], b = byS[j % byS.length];
      const span = mod(b.s - a.s, length) || length;
      const u = mod(s - a.s, length) / span, e = u * u * (3 - 2 * u);
      out[i] = pick(c[a.i]) * (1 - e) + pick(c[b.i]) * e;
    }
    return out;
  };

  const terrain = Float64Array.from(x, (_, i) => ground(x[i], y[i]));
  const lift = eased((c) => c.dz);
  const target: number[] = Array.from(terrain, (t, i) => t + lift[i]);
  // PR #12's constraint fit: stay near the ground inside grade, crest, dip and dig limits.
  const pn = Math.round(length / (3 * spacing)), pds = length / pn;
  const at = (a: ArrayLike<number>, f: number) => { const i = Math.floor(f), u = f - i; return a[mod(i, n)] * (1 - u) + a[mod(i + 1, n)] * u; };
  const coarse = Array.from(smooth(Float64Array.from({ length: pn }, (_, i) => at(target, (i * n) / pn)), 3));
  const fit = fitProfile(coarse, pds, {
    maxCutFillM: layout.dig, maxGrade: layout.grade / 100,
    minCrestRadiusM: spec.crest, minDipRadiusM: spec.dip, maxSweeps: quick ? 0 : 1500,
  }) as { z: number[]; solve_status: string };
  const z = smooth(Float64Array.from(x, (_, i) => { const f = (i * pn) / n, a = Math.floor(f), u = f - a; return fit.z[a % pn] * (1 - u) + fit.z[(a + 1) % pn] * u; }), 5);

  const grade = new Float64Array(n), kv0 = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    grade[i] = (z[(i + 1) % n] - z[mod(i - 1, n)]) / (2 * ds);
    kv0[i] = (z[mod(i + 4, n)] - 2 * z[i] + z[mod(i - 4, n)]) / (16 * ds * ds);
  }
  const kv = smooth(kv0, 3);
  const bank = eased((c) => c.bank);
  // Low side toward the inside of the corner, with a little crossfall everywhere.
  const camber = smooth(Float64Array.from(k, (q, i) => -Math.tan(((bank[i] + 1.2) * Math.PI) / 180) * Math.max(-1, Math.min(1, q * 90))), 6);

  const half = layout.width / 2;
  let line = new Float64Array(n), lineK = k, speed = new Float64Array(n), speedAt = new Float64Array(n), lapTime = 0;
  if (!quick) {
    const r = racingLine({ spec, n, ds, half, x, y, tx, ty, k, kv, grade, camber });
    line = r.line as Float64Array<ArrayBuffer>; lineK = r.lineK; lapTime = r.time;
    speed = r.v as Float64Array<ArrayBuffer>; speedAt = r.at as Float64Array<ArrayBuffer>;
  }
  const corners = byS.map(({ s, i }) => {
    const c = Math.round(s / ds) % n;
    let peak = 0, slow = 999, left = true;
    for (let d = -20; d <= 20; d++) {
      const j = mod(c + d, n);
      if (Math.abs(k[j]) > peak) { peak = Math.abs(k[j]); left = k[j] > 0; }
      slow = Math.min(slow, speed[j]);
    }
    return { index: i, s, radius: 1 / Math.max(peak, 1e-5), speed: slow, left };
  });

  const none = new Float64Array(n);
  const track: Track = {
    spec,
    flatL: none, flatR: none, kerbL: new Uint8Array(n), kerbR: new Uint8Array(n), pit: null,
    n, ds, length, half, x, y, z, terrain, tx, ty, k, kv, grade, camber, barL: new Float64Array(n).fill(half + 10), barR: new Float64Array(n).fill(half + 10),
    line, lineK, speed, speedAt, lapTime, topSpeed: Math.max(...speed),
    corners, vertexS, vertexR: raw.radius, cut: 0, fill: 0, maxCut: 0, maxFill: 0, climb: 0, maxGrade: 0, runoff: null,
    profileOk: true, crossing: findCrossing(x, y),
  };
  if (!quick) {
    [track.kerbL, track.kerbR] = placeKerbs(track);
    track.pit = track.crossing || spec.kind === 'kart' ? null : planPit(track, inside, layout.pit);
    track.runoff = sizeRunoff(track, (i) => layout.corners[i].surf ?? null);
    track.barL = track.runoff.left.bar; track.barR = track.runoff.right.bar;
  }
  const { barL, barR, pit } = track;
  const flat = (bar: Float64Array, side: number) => Float64Array.from(bar, (v, i) => Math.max(v + runoffFigures(track).service, pit?.side === side ? pit.flat[i] : 0));
  track.flatL = flat(barL, 1); track.flatR = flat(barR, -1);
  let cut = 0, fill = 0, maxCut = 0, maxFill = 0, climb = 0, maxGrade = 0;
  for (let i = 0; i < n; i++) {
    const d = z[i] - terrain[i], q = Math.abs(d);
    const vol = (q * (track.flatL[i] + track.flatR[i]) + (q * q) / BATTER) * ds;
    if (d < 0) { cut += vol; maxCut = Math.max(maxCut, q); } else { fill += vol; maxFill = Math.max(maxFill, q); }
    climb += Math.max(0, z[(i + 1) % n] - z[i]);
    maxGrade = Math.max(maxGrade, Math.abs(grade[i]) * 100);
  }

  Object.assign(track, { cut, fill, maxCut, maxFill, climb, maxGrade, profileOk: maxGrade <= layout.grade + 0.5 });
  return track;
}

export const onRoad = (t: Track, l: number) => Math.abs(l) <= t.half + KERB;

// Height of the finished ground at a lateral offset. Run-off flattens out beyond the kerb: carrying a banked
// corner's slope outward would build a berm that hides the corner. It never falls faster than Appendix O allows.
export function sectionHeight(t: Track, i: number, l: number) {
  const e = t.half + KERB, al = Math.abs(l);
  if (al <= e) return t.z[i] + t.camber[i] * l;
  const side = Math.sign(l), out = Math.min(RISE_MAX, Math.max(-FALL_MAX, t.camber[i] * side));
  return t.z[i] + t.camber[i] * side * e + out * (al - e);
}
export type Under = 'road' | 'kerb' | 'grass' | 'gravel' | 'asphalt';
export function surfaceAt(t: Track, i: number, l: number): Under {
  const off = Math.abs(l) - t.half;
  if (off < -0.6 || inLane(t.pit, i, l)) return 'road';
  if (off < KERB) return (l > 0 ? t.kerbL : t.kerbR)[i] ? 'kerb' : off < 0 ? 'road' : 'grass';
  const r = l > 0 ? t.runoff?.left : t.runoff?.right;
  if (!r || off < STRIP) return 'grass';
  if (off < r.tarOut[i]) return 'asphalt';
  return off > r.graIn[i] ? 'gravel' : 'grass';
}
