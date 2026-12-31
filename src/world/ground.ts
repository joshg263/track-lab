import * as THREE from 'three';
import type { Terrain } from '../core/terrain.ts';
import { BATTER, BATTER_REACH, sectionHeight, type Track } from '../core/track.ts';
import { signed } from '../core/pits.ts';
import { NOISE } from './glsl.ts';

const CHUNK = 120, NEAR_STEP = 2.5, FAR_STEP = 12, SKIRT = 7;
const ss = (a: number, b: number, v: number) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };

export interface GroundSample { h: number; corridor: number; earth: number; dist: number }

// Landscape height with the road's cuttings and embankments applied.
export class Carver {
  private flatL: Float64Array; private flatR: Float64Array; private widest: number;
  private tiles = new Map<number, number[]>();
  readonly track: Track; private terrain: Terrain;
  constructor(track: Track, terrain: Terrain) {
    this.track = track; this.terrain = terrain;
    this.flatL = track.flatL; this.flatR = track.flatR;
    this.widest = Math.max(...this.flatL, ...this.flatR);
  }
  // Is any earthworks edge within r of this point?
  reaches(cx: number, cy: number, r: number) {
    const t = this.track;
    for (let i = 0; i < t.n; i += 4) if (Math.hypot(t.x[i] - cx, t.y[i] - cy) < r + 5 + Math.max(this.flatL[i], this.flatR[i])) return true;
    return false;
  }
  private stationsNear(x: number, y: number) {
    const a = Math.floor(x / 60), b = Math.floor(y / 60), key = (a + 5000) * 20000 + b + 5000;
    let c = this.tiles.get(key);
    if (!c) {
      const t = this.track, cx = (a + 0.5) * 60, cy = (b + 0.5) * 60, far = this.widest + BATTER_REACH + 43; c = [];
      for (let i = 0; i < t.n; i += 4) {
        const dx = cx - t.x[i], dy = cy - t.y[i], d = Math.hypot(dx, dy);
        if (d < far && d < 48 + BATTER_REACH + Math.max(this.flatL[i], this.flatR[i])) c.push(i);
      }
      this.tiles.set(key, c);
    }
    return c;
  }
  sample(x: number, y: number, out: GroundSample): GroundSample {
    const t = this.track, n = t.n, T = this.terrain.sample(x, y);
    out.h = T; out.corridor = out.earth = 0; out.dist = 999;
    let lo = -1e9, hi = 1e9, best = 1e9, bi = -1, gap = 1e9;
    for (const i of this.stationsNear(x, y)) {
      const dx = x - t.x[i], dy = y - t.y[i], l = -dx * t.ty[i] + dy * t.tx[i], a = dx * t.tx[i] + dy * t.ty[i];
      const d = Math.abs(a) < 4.5 ? Math.abs(l) : Math.hypot(dx, dy);
      const flat = l > 0 ? this.flatL[i] : this.flatR[i], e = d - flat;
      if (d < best) { best = d; bi = i; }
      if (e > BATTER_REACH) continue;
      if (e < gap) gap = e;
      const rise = Math.max(0, e) * BATTER, z = sectionHeight(t, i, Math.max(-flat, Math.min(flat, l))) + t.grade[i] * Math.max(-4.5, Math.min(4.5, a));
      if (z - rise > lo) lo = z - rise;
      if (z + rise < hi) hi = z + rise;
    }
    if (bi < 0 || gap > 1e8) return out;
    let near = 1e18, at = bi;
    for (let q = -4; q <= 4; q++) { const j = (bi + q + n) % n, e = (x - t.x[j]) ** 2 + (y - t.y[j]) ** 2; if (e < near) { near = e; at = j; } }
    out.dist = Math.sqrt(near);
    const dx = x - t.x[at], dy = y - t.y[at];
    const l = -dx * t.ty[at] + dy * t.tx[at], a = dx * t.tx[at] + dy * t.ty[at];
    const flat = l > 0 ? this.flatL[at] : this.flatR[at];
    const bar = l > 0 ? t.barL[at] : t.barR[at];
    if (out.dist < flat) {
      out.h = sectionHeight(t, at, l) + t.grade[at] * a - 0.45 * (1 - ss(bar + 0.4, bar + 3, Math.abs(l)));
      out.corridor = 1;
    } else {
      let h = lo <= hi ? Math.min(hi, Math.max(lo, T)) : (lo + hi) / 2;
      h = T + (h - T) * ss(BATTER_REACH, BATTER_REACH - 18, gap);
      out.h = h;
      out.corridor = 1 - ss(0, 4, gap);
      out.earth = ss(0.3, 2.2, Math.abs(h - T));
    }
    return out;
  }
  // Coarse copy of the finished ground, quick enough for sight lines.
  coarse(step = 8) {
    const t = this.track, m = 130, x0 = Math.min(...t.x) - m, y0 = Math.min(...t.y) - m;
    const w = Math.ceil((Math.max(...t.x) + m - x0) / step) + 1, h = Math.ceil((Math.max(...t.y) + m - y0) / step) + 1, a = new Float32Array(w * h);
    const s: GroundSample = { h: 0, corridor: 0, earth: 0, dist: 0 };
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) a[j * w + i] = this.sample(x0 + i * step, y0 + j * step, s).h;
    // Barriers hide what is close behind them.
    const walls = new Set<number>();
    for (let i = 0; i < t.n; i += 3) for (const l of [t.barL[i], -t.barR[i]]) walls.add(Math.round((t.y[i] + t.tx[i] * l - y0) / step) * w + Math.round((t.x[i] - t.ty[i] * l - x0) / step));
    for (const o of walls) if (o >= 0 && o < a.length) a[o] += 1.1;
    // So does the pit building.
    const p = t.pit, roof = new Set<number>();
    if (p) for (let i = 0; i < t.n; i += 2) { const q = signed(t, i); if (q < p.boxFrom || q > p.boxTo) continue; for (const d of [21, 27, 33]) { const l = (t.half + d) * p.side; roof.add(Math.round((t.y[i] + t.tx[i] * l - y0) / step) * w + Math.round((t.x[i] - t.ty[i] * l - x0) / step)); } }
    for (const o of roof) if (o >= 0 && o < a.length) a[o] += 9;
    return (x: number, y: number) => {
      const u = Math.min(w - 1.001, Math.max(0, (x - x0) / step)), v = Math.min(h - 1.001, Math.max(0, (y - y0) / step)), i = u | 0, j = v | 0, p = u - i, q = v - j, o = j * w + i;
      return (a[o] * (1 - p) + a[o + 1] * p) * (1 - q) + (a[o + w] * (1 - p) + a[o + w + 1] * p) * q;
    };
  }
}

export class GroundMesh {
  group = new THREE.Group();
  private chunks: { mesh: THREE.Mesh; cx: number; cy: number; x0: number; y0: number; fine: boolean }[] = [];
  private mat: THREE.MeshStandardMaterial;
  private terrain: Terrain;

  constructor(terrain: Terrain, imagery: THREE.Texture, bbox: number[]) {
    this.terrain = terrain;
    imagery.wrapS = imagery.wrapT = THREE.MirroredRepeatWrapping;
    imagery.colorSpace = THREE.SRGBColorSpace;
    imagery.anisotropy = 8;
    this.mat = new THREE.MeshStandardMaterial({ map: imagery, roughness: 1, metalness: 0 });
    this.mat.onBeforeCompile = (s) => {
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aMix; varying vec3 vMix; varying vec3 vW;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMix=aMix; vW=(modelMatrix*vec4(position,1.)).xyz;');
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vMix; varying vec3 vW;${NOISE}`)
        .replace('#include <map_fragment>', /* glsl */ `
          vec3 img=texture2D(map,vMapUv).rgb;
          float dist=length(vViewPosition);
          float lum=dot(img,vec3(.3,.6,.1));
          vec3 up=normalize((vec4(normalize(vNormal),0.)*viewMatrix).xyz);
          float steep=1.-up.y;
          float open=smoothstep(.022,.075,lum)*(1.-smoothstep(.03,.12,steep));
          vec3 forest=mix(vec3(.035,.075,.022),vec3(.085,.135,.035),fbm(vW.xz*.06))*(.6+.8*mix(vnoise(vW.xz*.45),.5,smoothstep(500.,1500.,dist)));
          vec3 fields=mix(grassCol(vW.xz,dist),min(img,vec3(.16))*1.5,.4*open);
          vec3 c=mix(forest,fields,open);
          c=mix(c,grassCol(vW.xz,dist),vMix.x);
          c=mix(c,earthCol(vW.xz,vW.y,dist),vMix.y*(1.-vMix.x));
          diffuseColor.rgb=c;`);
    };
    this.uv = (x, y) => {
      const [lon, lat] = terrain.lonLat(x, y);
      return [(lon - bbox[0]) / (bbox[2] - bbox[0]), (lat - bbox[1]) / (bbox[3] - bbox[1])];
    };
    for (let x = terrain.minX; x < terrain.maxX - 1; x += CHUNK)
      for (let y = terrain.minY; y < terrain.maxY - 1; y += CHUNK) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
        mesh.receiveShadow = true;
        this.group.add(mesh);
        this.chunks.push({ mesh, x0: x, y0: y, cx: x + CHUNK / 2, cy: y + CHUNK / 2, fine: true });
      }
    this.group.add(this.horizon());
  }
  private uv: (x: number, y: number) => [number, number];

  // Hills past the edge of the survey, so the world does not end in a cliff.
  private horizon() {
    const T = this.terrain, step = 90, reach = 3600;
    const x0 = T.minX - reach, y0 = T.minY - reach;
    const nx = Math.ceil((T.maxX + reach - x0) / step), ny = Math.ceil((T.maxY + reach - y0) / step);
    const pos: number[] = [], uv: number[] = [], idx: number[] = [];
    for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) {
      const x = x0 + i * step, y = y0 + j * step;
      pos.push(x, T.sample(x, y) - (T.inside(x, y, -20) ? 25 : 0), -y); uv.push(...this.uv(x, y));
    }
    for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
      const cx = x0 + (i + 0.5) * step, cy = y0 + (j + 0.5) * step;
      if (T.inside(cx, cy, step * 1.5)) continue;
      const a = j * (nx + 1) + i;
      idx.push(a, a + 1, a + nx + 1, a + 1, a + nx + 2, a + nx + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aMix', new THREE.Float32BufferAttribute(new Float32Array(pos.length), 3));
    g.setIndex(idx); g.computeVertexNormals();
    return new THREE.Mesh(g, this.mat);
  }

  update(carver: Carver) {
    for (const c of this.chunks) {
      const near = carver.reaches(c.cx, c.cy, CHUNK * 0.71 + BATTER_REACH);
      if (!near && !c.fine) continue;
      c.mesh.geometry.dispose();
      c.mesh.geometry = this.build(c.x0, c.y0, near ? NEAR_STEP : FAR_STEP, near ? carver : null);
      c.fine = near;
    }
  }

  private build(x0: number, y0: number, step: number, carver: Carver | null) {
    const n = Math.round(CHUNK / step), w = n + 3;
    const s: GroundSample = { h: 0, corridor: 0, earth: 0, dist: 0 };
    const h = new Float32Array(w * w), mix = new Float32Array(w * w * 3);
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const x = x0 + (i - 1) * step, y = y0 + (j - 1) * step, o = j * w + i;
      if (carver) { carver.sample(x, y, s); h[o] = s.h; mix[o * 3] = s.corridor; mix[o * 3 + 1] = s.earth; }
      else h[o] = this.terrain.sample(x, y);
    }
    // Interior grid plus a ring that hangs down to hide joins between chunk sizes.
    const m = n + 1, pos = new Float32Array(w * w * 3), nor = new Float32Array(w * w * 3), uv = new Float32Array(w * w * 2);
    const cl = (v: number) => Math.min(m, Math.max(1, v));
    for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) {
      const o = j * w + i, a = cl(i), b = cl(j), q = b * w + a, edge = a !== i || b !== j;
      const x = x0 + (a - 1) * step, y = y0 + (b - 1) * step;
      pos[o * 3] = x; pos[o * 3 + 1] = h[q] - (edge ? SKIRT : 0); pos[o * 3 + 2] = -y;
      const gx = (h[q + 1] - h[q - 1]) / (2 * step), gy = (h[q + w] - h[q - w]) / (2 * step), l = Math.hypot(gx, gy, 1);
      nor[o * 3] = -gx / l; nor[o * 3 + 1] = 1 / l; nor[o * 3 + 2] = gy / l;
      const [u, v] = this.uv(x, y); uv[o * 2] = u; uv[o * 2 + 1] = v;
      if (edge) for (let k = 0; k < 3; k++) mix[o * 3 + k] = mix[q * 3 + k];
    }
    const idx: number[] = [];
    for (let j = 0; j < w - 1; j++) for (let i = 0; i < w - 1; i++) { const a = j * w + i; idx.push(a, a + 1, a + w, a + 1, a + w + 1, a + w); }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aMix', new THREE.BufferAttribute(mix, 3));
    g.setIndex(idx);
    return g;
  }
}
