import { G, loadPerKg, type Vehicle } from './vehicle.ts';

export interface PathForLap {
  ds: Float64Array;     // metres to the next sample along the racing line
  k: Float64Array;      // signed path curvature, left positive
  kv: Float64Array;     // vertical curvature, dip positive
  grade: Float64Array;  // rise per metre
  camber: Float64Array; // height gain per metre to the left
}

// Quasi-static lap: a corner speed ceiling, then a forward (engine) and a
// backward (brakes) pass that share grip between turning and speed change.
export function solveLap(p: PathForLap, c: Vehicle, gripUse = 1) {
  const n = p.k.length;
  const mu = c.mu * gripUse;
  const v = new Float64Array(n);
  const vmax = c.top;
  const aero = c.downforce / c.mass;
  const support = (i: number) => -Math.sign(p.k[i]) * p.camber[i] * G; // banking that helps
  for (let i = 0; i < n; i++) {
    const denom = Math.abs(p.k[i]) - mu * (p.kv[i] + aero);
    v[i] = denom > 1e-6 ? Math.min(vmax, Math.sqrt(Math.max(4, (mu * G + support(i)) / denom))) : vmax;
  }
  const spare = (i: number, s: number) => {
    const cap = mu * loadPerKg(c, s, p.kv[i]);
    const lat = Math.abs(p.k[i]) * s * s - support(i);
    return cap * Math.sqrt(Math.max(0.02, 1 - Math.min(1, Math.max(0, lat) / cap) ** 2));
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, s = Math.max(v[i], 5);
      const drive = Math.min(c.power / s / c.mass, spare(i, s) * 0.6);
      const a = drive - (c.drag * s * s + c.rolling) / c.mass - G * p.grade[i] - c.scrub * (p.k[i] * s * s) ** 2;
      v[j] = Math.min(v[j], Math.sqrt(Math.max(9, v[i] * v[i] + 2 * a * p.ds[i])));
    }
    for (let i = n - 1; i >= 0; i--) {
      const j = (i + 1) % n, s = v[j];
      const a = spare(j, s) * c.brakeUse + (c.drag * s * s) / c.mass + G * p.grade[i];
      v[i] = Math.min(v[i], Math.sqrt(v[j] * v[j] + 2 * Math.max(0.5, a) * p.ds[i]));
    }
  }
  let time = 0;
  const at = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    at[i] = time;
    time += (2 * p.ds[i]) / (v[i] + v[(i + 1) % n]);
  }
  return { v, time, at };
}
