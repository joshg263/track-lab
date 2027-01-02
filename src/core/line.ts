import { solveLap, type PathForLap } from './laptime.ts';
import { smooth } from './smooth.ts';
import type { Vehicle } from './vehicle.ts';

// Racing line by lap time. Each round asks the lap solver how much time a little less bend would save at
// every metre, bends the line accordingly inside the usable width, and keeps the fastest result. That is
// what makes it brake late, apex late before a straight, and run out to the kerb.
const mod = (i: number, n: number) => ((i % n) + n) % n;
const RHO = 0.0002; // solver stiffness
const GRIP_USE = 0.92;              // a driver leaves a little in hand
export const KERB_USE = 0.45;       // how far the wheels run onto a kerb at apex and exit

export interface LineInput { spec: Vehicle; n: number; ds: number; half: number; x: Float64Array; y: Float64Array; tx: Float64Array; ty: Float64Array; k: Float64Array; kv: Float64Array; grade: Float64Array; camber: Float64Array }

export function curvature(x: Float64Array, y: Float64Array, span: number) {
  const n = x.length, k = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const a = mod(i - span, n), b = mod(i + span, n);
    const ux = x[i] - x[a], uy = y[i] - y[a], vx = x[b] - x[i], vy = y[b] - y[i];
    k[i] = (2 * Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy)) / (Math.hypot(ux, uy) + Math.hypot(vx, vy));
  }
  return k;
}
export function measure(t: LineInput, line: Float64Array) {
  const { n } = t, lx = new Float64Array(n), ly = new Float64Array(n);
  for (let i = 0; i < n; i++) { lx[i] = t.x[i] - t.ty[i] * line[i]; ly[i] = t.y[i] + t.tx[i] * line[i]; }
  const lineK = smooth(curvature(lx, ly, 3), 1.5), ds = new Float64Array(n);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; ds[i] = Math.hypot(lx[j] - lx[i], ly[j] - ly[i]); }
  return { lineK, ...solveLap({ ds, k: lineK, kv: t.kv, grade: t.grade, camber: t.camber } as PathForLap, t.spec, GRIP_USE), ds };
}

// Bends matter where they set the speed, and more so when a long stretch depends on that speed.
function sensitivity(v: Float64Array, k: Float64Array, ds: Float64Array) {
  const n = v.length, w = new Float64Array(n), valley = new Int32Array(n);
  const low = (i: number) => v[i] <= v[mod(i - 1, n)] && v[i] < v[(i + 1) % n];
  let start = 0; for (let i = 0; i < n; i++) if (v[i] < v[start]) start = i;
  // Everything accelerating away from a slow point belongs to it, as does the braking before it.
  let own = start; for (let q = 0; q < n; q++) { const i = (start + q) % n; if (low(i)) own = i; valley[i] = v[(i + 1) % n] >= v[i] ? own : -1; }
  for (let q = n - 1, next = start; q >= 0; q--) { const i = (start + q) % n; if (low(i)) next = i; if (valley[i] < 0) valley[i] = next; }
  for (let i = 0; i < n; i++) w[valley[i]] += ds[i] / Math.max(8, v[i]) ** 3;
  const spread = smooth(w, 9), out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = (spread[i] * v[i] * v[i]) / Math.max(1 / 500, Math.abs(k[i])) ** 2;
  return out;
}

// Banded Cholesky. The loop is folded (0, n-1, 1, n-2, ...) so a closed lap stays narrow-banded.
class Loop {
  private pos: Int32Array; private a: Float64Array; private n: number;
  constructor(n: number) { this.n = n; this.pos = new Int32Array(n); let l = 0, r = n - 1; for (let q = 0; q < n; q++) { if (q % 2 === 0) this.pos[l++] = q; else this.pos[r--] = q; } this.a = new Float64Array(n * 5); }
  clear() { this.a.fill(0); }
  add(i: number, j: number, v: number) { const p = this.pos[i], q = this.pos[j]; if (p >= q) this.a[p * 5 + (p - q)] += v; }
  factor() {
    const { a, n } = this;
    for (let i = 0; i < n; i++) for (let d = Math.min(4, i); d >= 0; d--) {
      const j = i - d; let s = a[i * 5 + d];
      for (let e = d + 1; e <= 4 && i - e >= 0; e++) { const c = i - e; if (j - c <= 4) s -= a[i * 5 + e] * a[j * 5 + (j - c)]; }
      a[i * 5 + d] = d ? s / a[j * 5] : Math.sqrt(Math.max(1e-12, s));
    }
  }
  solve(b: Float64Array, out: Float64Array) {
    const { a, n, pos } = this, t = new Float64Array(n);
    for (let i = 0; i < n; i++) t[pos[i]] = b[i];
    for (let i = 0; i < n; i++) { let s = t[i]; for (let d = 1; d <= 4 && i - d >= 0; d++) s -= a[i * 5 + d] * t[i - d]; t[i] = s / a[i * 5]; }
    for (let i = n - 1; i >= 0; i--) { let s = t[i]; for (let d = 1; d <= 4 && i + d < n; d++) s -= a[(i + d) * 5 + d] * t[i + d]; t[i] = s / a[i * 5]; }
    for (let i = 0; i < n; i++) out[i] = t[pos[i]];
  }
}

export function racingLine(t: LineInput, rounds = 8) {
  const { n, ds, half } = t, sys = new Loop(n), wall = half - t.spec.halfWidth;
  let lo = new Float64Array(n).fill(-wall), hi = new Float64Array(n).fill(wall);
  const x = new Float64Array(n), z = new Float64Array(n), u = new Float64Array(n), b = new Float64Array(n), rhs = new Float64Array(n);
  // Smoothest path for the given weights: curvature is linear in the offsets about the current line.
  const relax = (line: Float64Array, w: Float64Array, tries: number) => {
    sys.clear(); b.fill(0); let mean = 0;
    const px = new Float64Array(n), py = new Float64Array(n); for (let i = 0; i < n; i++) { px[i] = t.x[i] - t.ty[i] * line[i]; py[i] = t.y[i] + t.tx[i] * line[i]; }
    for (let i = 0; i < n; i++) {
      const p = mod(i - 1, n), q = (i + 1) % n; let hx = px[q] - px[p], hy = py[q] - py[p]; const h = Math.hypot(hx, hy); hx /= h; hy /= h;
      const s = Math.sqrt(w[i]) * (4 / (h * h)), nx = -hy, ny = hx, dot = (j: number) => (-t.ty[j] * nx + t.tx[j] * ny) * s;
      const c0 = ((t.x[p] - 2 * t.x[i] + t.x[q]) * nx + (t.y[p] - 2 * t.y[i] + t.y[q]) * ny) * s, c = [dot(p), -2 * dot(i), dot(q)], id = [p, i, q];
      for (let e = 0; e < 3; e++) { b[id[e]] -= c[e] * c0; for (let f = 0; f < 3; f++) sys.add(id[e], id[f], c[e] * c[f]); }
      mean += c[1] * c[1];
    }
    const rho = (mean / n) * RHO;
    for (let i = 0; i < n; i++) sys.add(i, i, rho);
    sys.factor(); z.set(line); u.fill(0);
    for (let q = 0; q < tries; q++) {
      for (let i = 0; i < n; i++) rhs[i] = b[i] + rho * (z[i] - u[i]);
      sys.solve(rhs, x);
      for (let i = 0; i < n; i++) { const g = 1.6 * x[i] - 0.6 * z[i], v = Math.min(hi[i], Math.max(lo[i], g + u[i])); u[i] += g - v; z[i] = v; }
    }
    return smooth(z, 1);
  };
  const even = new Float64Array(n).fill(1);
  let line = relax(relax(new Float64Array(n), even, 120), even, 80), m = measure(t, line);
  // Kerbs may be used at the apex and on the way out, not on the way in.
  const bend = smooth(m.lineK, 3), a = new Float64Array(n).fill(-wall), c = new Float64Array(n).fill(wall);
  for (let i = 0; i < n; i++) if (Math.abs(bend[i]) > 1 / 500) {
    const s = Math.sign(bend[i]); if (s > 0) c[i] = wall + KERB_USE; else a[i] = -wall - KERB_USE;
    if (m.v[(i + 6) % n] >= m.v[i] - 0.05) for (let d = 0; d < (40 * t.spec.scale) / ds; d++) { const j = (i + d) % n; if (s > 0) a[j] = -wall - KERB_USE; else c[j] = wall + KERB_USE; }
  }
  lo = smooth(a, 3) as Float64Array<ArrayBuffer>; hi = smooth(c, 3) as Float64Array<ArrayBuffer>;
  line = relax(line, even, 80); m = measure(t, line);
  let mix = 1;
  for (let r = 0; r < rounds; r++) {
    const s = sensitivity(m.v, m.lineK, m.ds), mean = s.reduce((p, q) => p + q, 0) / n;
    const w = s.map((q) => 1 + mix * Math.min(12, q / mean));
    const next = relax(line, w, 60); let won = false;
    for (const step of [1, 0.4]) {
      const l = Float64Array.from(next, (v, i) => line[i] + (v - line[i]) * step), g = measure(t, l);
      if (g.time < m.time - 1e-3) { line = l; m = g; won = true; break; }
    }
    mix = won ? mix * 1.6 : mix * 0.45;
  }
  return { line, ...m };
}
