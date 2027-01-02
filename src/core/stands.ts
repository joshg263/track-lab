import type { Track } from './track.ts';

export interface Stand { x: number; y: number; h: number; face: number; modules: number; width: number; s: number; corners: number; share: number; sees: Uint8Array; main: boolean; small: boolean; turn: number }
export const MODULE = 22, ROWS = 22, MAIN_ROWS = 34, SMALL_ROWS = 7, RUN = 0.85, RISE = 0.5;
// Small ones are the open bleachers of a kart track.
type Size = Pick<Stand, 'main' | 'small'>;
export const rowsOf = (g: Size) => (g.main ? MAIN_ROWS : g.small ? SMALL_ROWS : ROWS);
export const depthOf = (g: Size) => rowsOf(g) * RUN + 1;
export const seatHeight = (g: Size) => (g.small ? 0.6 : 2) + rowsOf(g) * RISE * 0.6;
const mod = (i: number, n: number) => ((i % n) + n) % n;

// Which pieces of the lap can a seat see? Straight sight lines over the finished ground.
export function visible(t: Track, height: (x: number, y: number) => number, ex: number, ey: number, eye: number, face: number, step: number) {
  const m = Math.floor(t.n / step), out = new Uint8Array(m), fx = Math.cos(face), fy = Math.sin(face);
  for (let q = 0; q < m; q++) {
    const i = q * step, dx = t.x[i] - ex, dy = t.y[i] - ey, d = Math.hypot(dx, dy);
    if (d > 600 || dx * fx + dy * fy < d * 0.12) continue;
    const top = t.z[i] + 0.8; let ok = 1;
    for (let u = 24; u < d - 8; u += 12) if (height(ex + (dx * u) / d, ey + (dy * u) / d) > eye + ((top - eye) * u) / d) { ok = 0; break; }
    out[q] = ok;
  }
  return out;
}

// One long main stand facing the pits, then stands that each belong to a corner: outside the braking zone,
// the apex or the exit, wherever seats see the most that other stands don't.
export function placeStands(t: Track, height: (x: number, y: number) => number, inside: (x: number, y: number) => boolean, count: number): Stand[] {
  if (count < 1) return [];
  const step = 12, m = Math.floor(t.n / step);
  const action = new Float64Array(m); // braking and turning are worth watching
  for (let q = 0; q < m; q++) { const i = q * step, dv = Math.abs(t.speed[mod(i + 8, t.n)] - t.speed[mod(i - 8, t.n)]); action[q] = 0.5 + Math.min(1.5, Math.abs(t.k[i]) * 90) + Math.min(1.2, dv / 8); }
  const kart = t.spec.kind === 'kart';
  const spot = (i: number, side: number, modules: number, main: boolean): Stand | null => {
    const nx = -t.ty[i] * side, ny = t.tx[i] * side, w = modules * MODULE, deep = depthOf({ main, small: kart });
    const bar = side > 0 ? t.barL : t.barR, hits = side > 0 ? t.runoff!.left.hit : t.runoff!.right.hit;
    let set = 0, danger = 0; const span = Math.ceil(w / 2 / t.ds);
    for (let d = -span; d <= span; d += 3) danger = Math.max(danger, hits[mod(i + d, t.n)]);
    // Straight block: stand back far enough that the barrier's curve clears the front row.
    for (let d = -span; d <= span; d += 3) { const j = mod(i + d, t.n), l = bar[j] * side, bx = t.x[j] - t.ty[j] * l - t.x[i], by = t.y[j] + t.tx[j] * l - t.y[i]; if (Math.abs(bx * t.tx[i] + by * t.ty[i]) < w / 2 + 3) set = Math.max(set, bx * nx + by * ny); }
    if (set > bar[i] + 22) return null;
    set += kart ? 3 : 5 + Math.min(10, danger * 0.5);
    const x = t.x[i] + nx * set, y = t.y[i] + ny * set; let lo = 1e9, hi = -1e9;
    for (let a = -w / 2; a <= w / 2 + 0.1; a += w / (modules * 2)) for (const b of [0, deep / 2, deep]) {
      const px = x + t.tx[i] * a + nx * b, py = y + t.ty[i] * a + ny * b; if (!inside(px, py)) return null;
      for (let j = 0; j < t.n; j += 6) {
        const dx = px - t.x[j], dy = py - t.y[j], d = Math.hypot(dx, dy); if (d > 135) continue;
        const l = -dx * t.ty[j] + dy * t.tx[j], al = Math.abs(dx * t.tx[j] + dy * t.ty[j]) < 7 ? Math.abs(l) : d;
        if (al < (l > 0 ? Math.max(t.barL[j], t.flatL[j] - 6) : Math.max(t.barR[j], t.flatR[j] - 6)) + 2.5) return null;
      }
      const h = height(px, py); lo = Math.min(lo, h); hi = Math.max(hi, h - b * 0.35);
    }
    if (hi - lo > 11 || Math.abs(hi - t.z[i]) > 26) return null;
    return { x, y, h: hi, face: Math.atan2(-ny, -nx), modules, width: w, s: i * t.ds, corners: 0, share: 0, sees: new Uint8Array(m), main, small: kart, turn: 0 };
  };
  const look = (g: Stand) => {
    const b = depthOf(g) * 0.55;
    g.sees = visible(t, height, g.x - Math.cos(g.face) * b, g.y - Math.sin(g.face) * b, g.h + seatHeight(g) + 1, g.face, step);
    let c = 0; for (const v of g.sees) c += v;
    g.share = c / m; g.corners = t.corners.filter((q) => g.sees[Math.min(m - 1, Math.round(q.s / t.ds / step))]).length; return g;
  };
  const picked: Stand[] = [], seen = new Float64Array(m);
  const take = (c: Stand) => { picked.push(c); for (let q = 0; q < m; q++) seen[q] += c.sees[q]; };

  const p = t.pit, centre = p ? (p.boxFrom + p.boxTo) / 2 : 0;
  // A kart track gets short corner stands only.
  if (!kart) main: for (let long = 12; long >= 3; long--) for (const side of p ? [-p.side] : [1, -1]) for (const shift of [0, -30, 30, -60, 60, -90, 90]) {
    const g = spot(mod(Math.round((centre + shift) / t.ds), t.n), side, long, true); if (g) { take(look(g)); break main; }
  }
  const all: Stand[] = [];
  t.corners.forEach((c, turn) => {
    for (let d = kart ? -33 : -88; d <= (kart ? 44 : 132); d += kart ? 11 : 22) for (const side of [1, -1]) {
      const i = mod(Math.round((c.s + d) / t.ds), t.n), s = i * t.ds > t.length / 2 ? i * t.ds - t.length : i * t.ds;
      if (p && s > p.from - 20 && s < p.to + 20) continue; // the straight belongs to the main stand
      for (const long of kart ? [2, 1] : [5, 4, 3]) { const g = spot(i, side, long, false); if (g) { g.turn = turn + 1; all.push(look(g)); break; } }
    }
  });
  while (picked.length < count) {
    let best: Stand | null = null, bs = 0;
    for (const c of all) {
      if (picked.some((o) => Math.hypot(o.x - c.x, o.y - c.y) < (o.width + c.width) / 2 + 70 || (o.turn === c.turn && o.turn))) continue;
      let v = 0; for (let q = 0; q < m; q++) if (c.sees[q]) { const i = q * step, d = Math.hypot(t.x[i] - c.x, t.y[i] - c.y); v += (action[q] / (1 + (d / 240) ** 2)) / (1 + 1.4 * seen[q]); }
      v *= 0.7 + 0.08 * c.modules; if (v > bs) { bs = v; best = c; }
    }
    if (!best) break;
    take(best);
  }
  return picked;
}
