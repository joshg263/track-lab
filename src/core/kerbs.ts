import type { Track } from './track.ts';

// Kerbs go where the racing line meets the edge: raised ones at the apex, and ones that drop away at the
// exit, where cars run wide under power. That is how the FIA's circuit drawing standard pairs its types
// (5 cm rising ribbed kerb for apexes, 5 cm negative kerb for exits, both outside the white line).
export const APEX = 1, EXIT = 2;
export const KERB_RISE = 0.05;
const mod = (i: number, n: number) => ((i % n) + n) % n;
export function placeKerbs(t: Pick<Track, 'n' | 'ds' | 'half' | 'line' | 'lineK' | 'speed' | 'spec'>): [Uint8Array, Uint8Array] {
  const { n, ds } = t, st = (m: number) => Math.round((m * t.spec.scale) / ds), out: [Uint8Array, Uint8Array] = [new Uint8Array(n), new Uint8Array(n)];
  for (const [q, side] of [[0, 1], [1, -1]] as const) {
    const kind = new Uint8Array(n), touch = (i: number) => t.line[i] * side > t.half - (t.spec.halfWidth + 0.45);
    for (let i = 0; i < n; i++) {
      if (!touch(i)) continue;
      if (t.lineK[i] * side > 1 / 700) { kind[i] = APEX; continue; }
      // Exit: the car has just been turning away from this edge and is still finishing the corner.
      let bend = 0; for (let d = 0; d <= st(75); d += 2) bend = Math.max(bend, -t.lineK[mod(i - d, n)] * side);
      let ahead = 0; for (let d = 0; d <= st(40); d += 2) ahead = Math.max(ahead, Math.abs(t.lineK[(i + d) % n]));
      const speeding = t.speed[(i + st(12)) % n] >= t.speed[mod(i - st(12), n)] - 0.3;
      if (bend > 1 / 420 && speeding && ahead < bend) kind[i] = EXIT;
    }
    // Lead in and run out, and never a stub shorter than a car needs.
    for (const [type, before, after, least] of [[EXIT, 14, 16, 30], [APEX, 5, 5, 12]] as const) for (let i = 0; i < n; i++) {
      if (kind[i] !== type || kind[mod(i - 1, n)] === type) continue;
      let e = 0; while (e < n && kind[(i + e + 1) % n] === type) e++;
      const pad = Math.max(0, (least * t.spec.scale) / ds - e - st(before + after)) / 2;
      for (let d = -st(before) - Math.ceil(pad); d <= e + st(after) + Math.ceil(pad); d++) { const j = mod(i + d, n); if (type === APEX || out[q][j] === 0) out[q][j] = type; }
    }
  }
  return out;
}
