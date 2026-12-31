// Real elevation data, sampled smoothly. Layout space: x east, y north, metres.
export interface TerrainMeta { left: number; top: number; res_x: number; res_y: number; rows: number; cols: number }
export interface Frame { lon0: number; lat0: number }

const mirror = (i: number, n: number) => {
  const p = 2 * (n - 1);
  i = ((i % p) + p) % p;
  return i < n ? i : p - i;
};
const cubic = (a: number, b: number, c: number, d: number, t: number) =>
  b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * (b - c) + d - a)));

export class Terrain {
  heights: Float32Array;
  meta: TerrainMeta;
  sx: number;
  sy = 111320;
  minX: number; maxX: number; minY: number; maxY: number;
  private frame: Frame;

  constructor(heights: Float32Array, meta: TerrainMeta, frame: Frame) {
    this.heights = heights;
    this.meta = meta;
    this.frame = frame;
    this.sx = 111320 * Math.cos((frame.lat0 * Math.PI) / 180);
    this.minX = (meta.left - frame.lon0) * this.sx;
    this.maxX = this.minX + meta.cols * meta.res_x * this.sx;
    this.maxY = (meta.top - frame.lat0) * this.sy;
    this.minY = this.maxY - meta.rows * meta.res_y * this.sy;
  }

  // Bicubic, so the 30 m source grid does not read as facets. Mirrors past the edge.
  sample(x: number, y: number): number {
    const { rows, cols, res_x, res_y } = this.meta;
    const c = (x - this.minX) / (res_x * this.sx) - 0.5;
    const r = (this.maxY - y) / (res_y * this.sy) - 0.5;
    const c0 = Math.floor(c), r0 = Math.floor(r);
    const u = c - c0, v = r - r0;
    const row = (k: number) => {
      const o = mirror(r0 + k, rows) * cols;
      const h = this.heights;
      return cubic(h[o + mirror(c0 - 1, cols)], h[o + mirror(c0, cols)], h[o + mirror(c0 + 1, cols)], h[o + mirror(c0 + 2, cols)], u);
    };
    return cubic(row(-1), row(0), row(1), row(2), v);
  }

  lonLat(x: number, y: number): [number, number] {
    return [this.frame.lon0 + x / this.sx, this.frame.lat0 + y / this.sy];
  }

  inside(x: number, y: number, margin = 0) {
    return x > this.minX + margin && x < this.maxX - margin && y > this.minY + margin && y < this.maxY - margin;
  }
}
