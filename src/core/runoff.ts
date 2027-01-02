import { G } from './vehicle.ts';
import { SERVICE, StationGrid, smooth, type Track } from './track.ts';

// Run-off sizing. Method: like the FIA's circuit simulation, send cars off the road from points all
// round the lap, slow them on the run-off surface, and see where and how hard they reach a barrier.
//
// From FIA Appendix O (2026), article 7: run-off is mainly on the outside of corners, typically 30-100 m
// deep depending on approach and cornering speed; it may rise 25% at most and fall 3% at most;
// a shallow impact angle calls for a smooth continuous barrier, a steep one for an energy-absorbing barrier.
export const DEPTH_MIN = 30, DEPTH_MAX = 100, FALL_MAX = 0.03, RISE_MAX = 0.015;
// Our own working assumptions, because Appendix O does not publish these numbers.
export const ASSUME = {
  slide: 0.9,             // grip of sliding tyres on asphalt; they also use what downforce is left
  aeroLeft: 0.4,          // share of downforce kept by a car that is out of shape
  gravelG: 1.15, grassG: 0.35,
  skip: 5,                // m a car skims over gravel before it digs in
  brakeLoss: 0.2,         // share of the braking energy lost in a brake problem
  shallow: (14 * Math.PI) / 180,
  absorb: 15,             // m/s into the barrier that an energy-absorbing barrier should see
  plain: 7,               // m/s into the barrier that a plain barrier should see
};

// The same method for both machines, each with its own sizes.
const F1 = { ...ASSUME, depthMin: DEPTH_MIN, depthMax: DEPTH_MAX, base: 5, real: 18, neighbour: 45, service: 6, atLeast: 0, surfaceFrom: 13, surfaceOver: 8 };
// Karts arrive slower but have no bodywork, so the target speed into a barrier is lower. They have one brake on
// one axle, so a brake problem costs more. CIK-FIA asks for a simulation at kart speed rather than a fixed depth,
// so like the car's these numbers are our assumptions.
// Barriers never come closer than 2 m: wider than CIK-FIA's 1.8 m verge, and equal to JAF's minimum. Outside
// corners they stand at least 5 m back, as JAF asks at fast ones.
const KARTING: typeof F1 = { ...F1, slide: 0.85, aeroLeft: 0, brakeLoss: 0.5, gravelG: 0.95, skip: 2, absorb: 7, plain: 3.5, depthMin: 5, depthMax: 30, base: 2.2, real: 4, neighbour: 24, service: 2.5, atLeast: 6, surfaceFrom: 3.5, surfaceOver: 2 };
export const runoffFigures = (t: Pick<Track, 'spec'>) => (t.spec.kind === 'kart' ? KARTING : F1);

export type Surface = 'gravel' | 'asphalt';
export interface RunoffSide {
  bar: Float64Array;                       // barrier distance from the centreline
  tarOut: Float64Array; graIn: Float64Array; // metres beyond the road edge: asphalt until, gravel from
  hit: Float64Array;                       // worst speed into the barrier here, m/s
  want: Float64Array;                      // barrier distance wanted before any clash with other track
}
export interface CornerRunoff { index: number; left: boolean; surface: Surface; approach: number; want: number; have: number; hit: number; ok: boolean }

const mod = (i: number, n: number) => ((i % n) + n) % n;
export const STRIP = 2.6; // kerb then a grass strip, before any run-off surface

export function sizeRunoff(t: Track, choice: (corner: number) => Surface | null): { left: RunoffSide; right: RunoffSide; corners: CornerRunoff[] } {
  const { n, ds, half } = t, CAR = t.spec, A = runoffFigures(t), st = (m: number) => Math.round((m * CAR.scale) / ds);
  // Which corner does each station belong to?
  const owner = new Int16Array(n);
  let cur = t.corners.length - 1;
  const mids = t.corners.map((c, q) => { const b = t.corners[(q + 1) % t.corners.length]; return mod(c.s + mod(b.s - c.s, t.length) * 0.5, t.length); });
  for (let i = 0; i < n; i++) { const s = i * ds; let best = 1e9; for (let q = 0; q < mids.length; q++) { const d = mod(mids[q] - s, t.length); if (d < best) { best = d; cur = q; } } owner[i] = cur; }

  const info = t.corners.map((c) => {
    const at = Math.round(c.s / ds);
    let approach = 0, slow = 999;
    for (let d = -st(170); d <= st(30); d++) approach = Math.max(approach, t.speed[mod(at + d, n)]);
    for (let d = -st(30); d <= st(30); d++) slow = Math.min(slow, t.speed[mod(at + d, n)]);
    // Heavy braking: asphalt lets a driver keep braking and steering. Fast corners: gravel sheds speed sooner.
    const surface: Surface = choice(c.index) ?? (approach - slow > 24 * CAR.scale ? 'asphalt' : 'gravel');
    return { approach, slow, surface };
  });

  interface Shot { j: number; l: number; out: number; angle: number }
  // Straight-on path from station i. Calls back with lateral position and speed toward the barrier.
  const shoot = (i: number, v0: number, side: number, surface: Surface, visit: (s: Shot) => boolean) => {
    const slope = (t.line[(i + 2) % n] - t.line[mod(i - 2, n)]) / (4 * ds);
    let hx = t.tx[i] - t.ty[i] * slope, hy = t.ty[i] + t.tx[i] * slope; const hl = Math.hypot(hx, hy); hx /= hl; hy /= hl;
    let x = t.x[i] - t.ty[i] * t.line[i], y = t.y[i] + t.tx[i] * t.line[i], v2 = v0 * v0, j = i, dug = 0;
    const step = 2;
    for (let q = 0; q < 160 && v2 > 9; q++) {
      x += hx * step; y += hy * step;
      let bd = 1e12, bj = j;
      for (let d = 0; d < 9; d++) { const k = (j + d) % n, e = (x - t.x[k]) ** 2 + (y - t.y[k]) ** 2; if (e < bd) { bd = e; bj = k; } }
      j = bj;
      const l = (-(x - t.x[j]) * t.ty[j] + (y - t.y[j]) * t.tx[j]) * side, edge = l - half;
      let g = A.slide * (1 + (A.aeroLeft * CAR.downforce * v2) / CAR.mass / G);
      if (edge > 0 && edge < STRIP) g = A.grassG;
      else if (edge > 0 && surface === 'gravel') { dug += step; g = dug < A.skip ? 0.3 : A.gravelG; }
      const toward = (-hx * t.ty[j] + hy * t.tx[j]) * side, along = hx * t.tx[j] + hy * t.ty[j];
      const climb = t.grade[j] * along + Math.min(RISE_MAX, Math.max(-FALL_MAX, t.camber[j] * side)) * toward;
      v2 -= 2 * (Math.max(0, g + climb) * G + (CAR.drag * v2) / CAR.mass) * step;
      if (l < -half - 1) return;            // drifted off the inside: not this case
      if (edge > 0 && !visit({ j, l, out: Math.sqrt(Math.max(0, v2)) * Math.max(0, toward), angle: Math.atan2(toward, along) })) return;
    }
  };
  // Cars leave with a loss of grip at racing speed, or carrying extra speed after a brake problem.
  const departures = (visitor: (i: number, side: number) => (s: Shot) => boolean) => {
    for (let i = 0; i < n; i += 3) {
      let bend = 0; for (let d = 0; d <= st(60); d += 4) { const k = t.k[(i + d) % n]; if (Math.abs(k) > Math.abs(bend)) bend = k; }
      if (Math.abs(bend) < 1 / 700) continue;
      const side = bend > 0 ? -1 : 1, me = info[owner[i]];
      let top = t.speed[i]; for (let d = 0; d < st(170); d += 6) top = Math.max(top, t.speed[mod(i - d, n)]);
      const v = t.speed[i], late = Math.sqrt(v * v + A.brakeLoss * (top * top - v * v));
      shoot(i, v, side, me.surface, visitor(i, side));
      if (late > v + 2) shoot(i, late, side, me.surface, visitor(i, side));
    }
  };

  // 1. How far out must the barrier be for the impact to be survivable?
  const need = { 1: new Float64Array(n), [-1]: new Float64Array(n) } as Record<number, Float64Array>;
  for (let i = 0; i < n; i++) need[1][i] = need[-1][i] = half + A.base + t.speed[i] * 0.05;
  departures((_i, side) => (s) => {
    const a = need[side], depth = s.l - half;
    if (s.angle > A.shallow && s.out > A.absorb && s.l > a[s.j]) a[s.j] = Math.min(half + A.depthMax, s.l + 4);
    return depth < A.depthMax;
  });

  if (A.atLeast) for (const c of t.corners) for (let m = -6; m <= 15; m += ds) { const a = need[c.left ? -1 : 1], j = mod(Math.round((c.s + m) / ds), n); a[j] = Math.max(a[j], half + A.atLeast); }

  // 2. Fit it on the ground: no overlap with other parts of the lap.
  const grid = new StationGrid(t.x, t.y, 40, 2), near: number[] = [];
  const fit = (side: number): RunoffSide => {
    let a = need[side];
    // Real corners get at least the typical minimum.
    const big = new Float64Array(n); for (let i = 0; i < n; i++) big[i] = a[i];
    for (let i = 0; i < n; i++) if (a[i] > half + A.real) big[i] = Math.max(a[i], half + A.depthMin);
    // Fences open and close at a sensible angle.
    a = big.slice(); const rate = 0.55 * ds;
    for (let p = 0; p < 2; p++) { for (let i = 0; i < n; i++) a[(i + 1) % n] = Math.max(a[(i + 1) % n], a[i] - rate); for (let i = n - 1; i >= 0; i--) a[i] = Math.max(a[i], a[(i + 1) % n] - rate); }
    const want = smooth(a, 4);
    const lim = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const nx = -t.ty[i] * side, ny = t.tx[i] * side; let q = want[i];
      if (t.k[i] * side > 0.0015) q = Math.min(q, 0.72 / Math.abs(t.k[i]));
      for (const j of grid.near(t.x[i], t.y[i], 2 * q + 6, near)) {
        const arc = Math.abs(i - j); if (Math.min(arc, n - arc) * ds < A.neighbour) continue;
        const dx = t.x[j] - t.x[i], dy = t.y[j] - t.y[i], f = nx * dx + ny * dy;
        if (f > 0.5) q = Math.min(q, (dx * dx + dy * dy) / (2 * f) - A.service * 0.5 - 0.7 * Math.abs(t.z[i] - t.z[j]));
      }
      // Keep other stretches' run-off out of the paddock.
      if (t.pit) for (const j of grid.near(t.x[i], t.y[i], q + 100, near)) {
        if (!t.pit.flat[j] || t.pit.flat[i]) continue;
        while (q > half + 5) { const dx = t.x[i] + nx * q - t.x[j], dy = t.y[i] + ny * q - t.y[j], l = (-dx * t.ty[j] + dy * t.tx[j]) * t.pit.side; if (Math.abs(dx * t.tx[j] + dy * t.ty[j]) < 6 && l > -5 && l < t.pit.flat[j] + SERVICE) q -= 2; else break; }
      }
      lim[i] = Math.max(half + 2, q);
    }
    const mn = new Float64Array(n);
    for (let i = 0; i < n; i++) { let q = 1e9; for (let d = -5; d <= 5; d++) q = Math.min(q, lim[mod(i + d, n)]); mn[i] = q; }
    // Close gently toward pinch points too.
    for (let p = 0; p < 2; p++) { for (let i = 0; i < n; i++) mn[(i + 1) % n] = Math.min(mn[(i + 1) % n], mn[i] + 1.1 * ds); for (let i = n - 1; i >= 0; i--) mn[i] = Math.min(mn[i], mn[(i + 1) % n] + 1.1 * ds); }
    const bar = smooth(mn, 2.5), pit = t.pit?.side === side ? t.pit : null;
    if (pit) for (let i = 0; i < n; i++) if (pit.edge[i]) bar[i] = want[i] = pit.edge[i];
    const tar = new Float64Array(n), gra = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const depth = bar[i] - half, on = Math.min(1, Math.max(0, (depth - A.surfaceFrom) / A.surfaceOver)), kind = info[owner[i]].surface;
      tar[i] = STRIP + (kind === 'asphalt' ? (depth > 45 ? depth * 0.62 : depth) - STRIP : 0) * on;
      gra[i] = kind === 'asphalt' ? (depth > 45 ? depth * 0.62 : depth + 3) : STRIP + 1.5 + (1 - on) * (depth - STRIP);
    }
    if (pit) for (let i = 0; i < n; i++) if (pit.edge[i]) { tar[i] = STRIP; gra[i] = 200; }
    return { bar, tarOut: smooth(tar, 4), graIn: smooth(gra, 4), hit: new Float64Array(n), want };
  };
  let left = fit(1), right = fit(-1);

  // 3. Send the cars again, record what they hit, and move the barrier back where that is still too hard.
  const check = () => departures((_i, side) => (s) => {
    const r = side > 0 ? left : right;
    if (s.l < r.bar[s.j]) return true;
    if (s.angle > A.shallow || s.out > A.absorb) r.hit[s.j] = Math.max(r.hit[s.j], s.out);
    return false;
  });
  check();
  for (let pass = 0; pass < 2; pass++) {
    let again = false;
    for (const side of [1, -1]) {
      const r = side > 0 ? left : right, a = need[side];
      for (let i = 0; i < n; i++) if (r.hit[i] > A.absorb && r.want[i] < half + A.depthMax - 1) {
        again = true;
        const v = Math.min(half + A.depthMax, r.want[i] + (r.hit[i] ** 2 - A.absorb ** 2) / (2 * G) + 2);
        for (let d = -4; d <= 4; d++) { const j = mod(i + d, n); a[j] = Math.max(a[j], v); }
      }
    }
    if (!again) break;
    left = fit(1); right = fit(-1); check();
  }

  const corners = t.corners.map((c, q) => {
    const side = c.left ? right : left; let want = 0, have = 0, hit = 0, gap = 0; const at = Math.round(c.s / ds);
    for (let d = -st(60); d <= st(150); d++) {
      const i = mod(at + d, n); if (owner[i] !== q && d > st(20)) break;
      if (owner[i] !== q) continue;
      want = Math.max(want, side.want[i] - half); have = Math.max(have, side.bar[i] - half); hit = Math.max(hit, side.hit[i]); gap = Math.max(gap, side.want[i] - side.bar[i]);
    }
    return { index: c.index, left: c.left, surface: info[q].surface, approach: info[q].approach, want, have, hit, ok: hit <= A.absorb * 1.1 };
  });
  return { left, right, corners };
}
