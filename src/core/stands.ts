import type { Track } from './track.ts';

export interface Stand { x: number; y: number; h: number; face: number; width: number; s: number; corners: number; share: number; sees: Uint8Array; main: boolean }
export const STAND_DEPTH = 15, STAND_ROWS = 14;
const mod = (i: number, n: number) => ((i % n) + n) % n;

// Which pieces of the lap can a seat see? Straight sight lines over the finished ground.
export function visible(t: Track, height: (x: number, y: number) => number, ex: number, ey: number, eye: number, face: number, step: number) {
  const m = Math.floor(t.n / step), out = new Uint8Array(m), fx = Math.cos(face), fy = Math.sin(face);
  for (let q = 0; q < m; q++) {
    const i = q * step, dx = t.x[i] - ex, dy = t.y[i] - ey, d = Math.hypot(dx, dy);
    if (d > 600 || dx * fx + dy * fy < d * 0.17) continue;
    const top = t.z[i] + 0.8; let ok = 1;
    for (let u = 22; u < d - 8; u += 12) if (height(ex + (dx * u) / d, ey + (dy * u) / d) > eye + ((top - eye) * u) / d) { ok = 0; break; }
    out[q] = ok;
  }
  return out;
}

// Main stand on the start straight, then the spots that add the most: corners seen, close action, new parts of the lap.
export function placeStands(t: Track, height: (x: number, y: number) => number, inside: (x: number, y: number) => boolean, count: number): Stand[] {
  if (count < 1) return [];
  const step = 12, m = Math.floor(t.n / step), width = 44;
  const action = new Float64Array(m); // braking and turning are worth watching
  for (let q = 0; q < m; q++) { const i = q * step, dv = Math.abs(t.speed[mod(i + 8, t.n)] - t.speed[mod(i - 8, t.n)]); action[q] = 0.5 + Math.min(1.5, Math.abs(t.k[i]) * 90) + Math.min(1.2, dv / 8); }
  const all: (Stand & { set: number })[] = [];
  const clear = (x: number, y: number, face: number) => {
    if (!inside(x, y)) return false;
    const cx = Math.cos(face), cy = Math.sin(face);
    for (const [a, b] of [[0, 0], [0, 1], [0, -1], [1, 0.5], [1, -0.5], [0.5, 1], [0.5, -1]]) {
      const px = x - cx * a * STAND_DEPTH - cy * b * width * 0.5, py = y - cy * a * STAND_DEPTH + cx * b * width * 0.5;
      for (let i = 0; i < t.n; i += 4) {
        const dx = px - t.x[i], dy = py - t.y[i], d = Math.hypot(dx, dy); if (d > 125) continue;
        const l = -dx * t.ty[i] + dy * t.tx[i];
        if (d < (l > 0 ? t.barL[i] : t.barR[i]) + 2.5) return false;
      }
    }
    return true;
  };
  for (let i = 0; i < t.n; i += Math.round(36 / t.ds)) for (const side of [1, -1]) {
    if (Math.min(i, t.n - i) * t.ds < 45) continue; // the start gantry would block the view
    const bar = side > 0 ? t.barL : t.barR, hit = side > 0 ? t.runoff!.left.hit : t.runoff!.right.hit;
    let danger = 0; for (let d = -15; d <= 15; d++) danger = Math.max(danger, hit[mod(i + d, t.n)]);
    const set = bar[i] + 5 + Math.min(14, danger * 0.7), nx = -t.ty[i] * side, ny = t.tx[i] * side;
    const x = t.x[i] + nx * set, y = t.y[i] + ny * set, face = Math.atan2(-ny, -nx);
    if (!clear(x, y, face)) continue;
    const h = Math.max(height(x, y), height(x + nx * STAND_DEPTH, y + ny * STAND_DEPTH) - 4);
    if (Math.abs(h - t.z[i]) > 26) continue;
    const sees = visible(t, height, x + nx * 7, y + ny * 7, h + 7.5, face, step);
    let share = 0; for (const v of sees) share += v;
    const corners = t.corners.filter((c) => sees[Math.min(m - 1, Math.round(c.s / t.ds / step))]).length;
    all.push({ x, y, h, face, width, s: i * t.ds, corners, share: share / m, sees, main: false, set });
  }
  const picked: Stand[] = [], seen = new Float64Array(m);
  const take = (c: Stand) => { picked.push(c); for (let q = 0; q < m; q++) seen[q] += c.sees[q]; };
  const start = all.filter((c) => mod(c.s + 160, t.length) < 320).sort((a, b) => b.share - a.share)[0];
  if (start) { start.main = true; take(start); }
  while (picked.length < count) {
    let best: Stand | null = null, bs = 0;
    for (const c of all) {
      if (picked.some((p) => Math.hypot(p.x - c.x, p.y - c.y) < 130)) continue;
      let v = 0; for (let q = 0; q < m; q++) if (c.sees[q]) { const i = q * step, d = Math.hypot(t.x[i] - c.x, t.y[i] - c.y); v += (action[q] / (1 + (d / 260) ** 2)) / (1 + 1.4 * seen[q]); }
      if (v > bs) { bs = v; best = c; }
    }
    if (!best) break;
    take(best);
  }
  return picked;
}
