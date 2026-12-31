const mod = (i: number, n: number) => ((i % n) + n) % n;

// Gaussian smoothing around a closed lap.
export function smooth(a: Float64Array, sigma: number): Float64Array {
  const n = a.length, rad = Math.min(Math.ceil(sigma * 3), (n - 1) >> 1);
  if (rad < 1) return a.slice();
  const w: number[] = [];
  let sum = 0;
  for (let k = -rad; k <= rad; k++) { const g = Math.exp((-0.5 * k * k) / (sigma * sigma)); w.push(g); sum += g; }
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let k = -rad; k <= rad; k++) s += a[mod(i + k, n)] * w[k + rad];
    out[i] = s / sum;
  }
  return out;
}
