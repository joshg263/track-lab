import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Track } from '../core/track.ts';
import type { Terrain } from '../core/terrain.ts';
import { Carver, type GroundSample } from './ground.ts';

const mod = (i: number, n: number) => ((i % n) + n) % n;
const rnd = (a: number, b: number) => { const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return s - Math.floor(s); };
const paint = (g: THREE.BufferGeometry, hex: number) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3));
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
};
const matte = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });

function treeShapes() {
  const trunk = (h: number) => paint(new THREE.CylinderGeometry(0.14, 0.24, h, 5).translate(0, h / 2, 0), 0x4a3826);
  const shade = (g: THREE.BufferGeometry) => { // darker underneath
    const p = g.attributes.position, c = g.attributes.color; g.computeBoundingBox();
    const b = g.boundingBox!;
    for (let i = 0; i < p.count; i++) { const f = 0.5 + 0.6 * ((p.getY(i) - b.min.y) / (b.max.y - b.min.y)); c.setXYZ(i, c.getX(i) * f, c.getY(i) * f, c.getZ(i) * f); }
    return g;
  };
  const cone = (r: number, h: number, y: number) => paint(new THREE.ConeGeometry(r, h, 7).translate(0, y, 0), 0x2f5428);
  const blob = (r: number, x: number, y: number, z: number, d = 0) => paint(new THREE.IcosahedronGeometry(r, d).scale(1, 0.85, 1).translate(x, y, z), 0x5a7a2c);
  return [
    mergeGeometries([trunk(2), shade(mergeGeometries([cone(2.1, 4.2, 3.6), cone(1.6, 3.6, 5.9), cone(1.05, 3, 8)])!)])!,
    mergeGeometries([trunk(2.6), shade(mergeGeometries([blob(2.1, 0, 4.6, 0, 1), blob(1.5, 1.2, 3.8, 0.5), blob(1.4, -1, 5.3, -0.6)])!)])!,
  ];
}
const shapes = treeShapes();

export class Props {
  group = new THREE.Group();
  private terrain: Terrain;
  private open: (x: number, y: number) => number;
  constructor(terrain: Terrain, open: (x: number, y: number) => number) { this.terrain = terrain; this.open = open; }

  clear() {
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !shapes.includes(m.geometry as never)) m.geometry.dispose(); if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
    this.group.clear();
  }

  update(t: Track, carver: Carver) {
    this.clear();
    this.trees(t, carver);
    this.barriers(t);
    this.boards(t);
    this.startGantry(t);
    this.stands(t);
  }

  private trees(t: Track, carver: Carver) {
    const T = this.terrain, step = 12, cell = 240;
    const bins = new Map<string, { m: THREE.Matrix4[]; c: THREE.Color[] }>();
    const s: GroundSample = { h: 0, corridor: 0, earth: 0, gravel: 0, dist: 0 };
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); y0 = Math.min(y0, t.y[i]); y1 = Math.max(y1, t.y[i]); }
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let a = Math.floor((x0 - 320) / step); a * step < x1 + 320; a++) for (let b = Math.floor((y0 - 320) / step); b * step < y1 + 320; b++) {
      const x = (a + rnd(a, b) * 0.9) * step, y = (b + rnd(b, a + 9) * 0.9) * step;
      if (!T.inside(x, y, 15)) continue;
      const r = rnd(a * 3, b * 7);
      const h0 = T.sample(x, y), slope = Math.hypot(T.sample(x + 8, y) - h0, T.sample(x, y + 8) - h0) / 8;
      const wood = Math.min(1, slope * 3.2) * 0.8 + (1 - this.open(x, y)) * 0.45;
      const close = carver.touches(x, y, 110);
      if (r > wood * (close ? 1 : 0.55) + 0.006) continue;
      carver.sample(x, y, s);
      if (s.corridor > 0.02 || s.earth > 0.35) continue;
      const kind = rnd(a, b * 5) < 0.45 ? 0 : 1, size = 0.8 + rnd(a * 5, b) * 0.95;
      const key = `${kind}|${Math.floor(x / cell)}|${Math.floor(y / cell)}`;
      let bin = bins.get(key); if (!bin) bins.set(key, (bin = { m: [], c: [] }));
      q.setFromAxisAngle(up, r * 90);
      bin.m.push(new THREE.Matrix4().compose(new THREE.Vector3(x, s.h - 0.3, -y), q, new THREE.Vector3(size, size * (0.85 + rnd(b, a) * 0.4), size)));
      const v = 0.75 + rnd(a + 3, b) * 0.5;
      bin.c.push(new THREE.Color(v * (0.9 + rnd(a, b + 4) * 0.35), v, v * 0.85));
    }
    for (const [key, bin] of bins) {
      const mesh = new THREE.InstancedMesh(shapes[+key[0]], matte, bin.m.length);
      bin.m.forEach((m, i) => { mesh.setMatrixAt(i, m); mesh.setColorAt(i, bin.c[i]); });
      mesh.computeBoundingSphere();
      mesh.castShadow = true;
      this.group.add(mesh);
    }
  }

  private barriers(t: Track) {
    const pos: number[] = [], col: number[] = [], idx: number[] = [];
    const steel = new THREE.Color(0x9aa1a3), dark = new THREE.Color(0x6b7275), red = new THREE.Color(0xb3261c), white = new THREE.Color(0xe4e4de);
    for (const side of [1, -1]) {
      const bar = side > 0 ? t.barL : t.barR, base = pos.length / 3, stride = 2, m = Math.floor(t.n / stride);
      for (let r = 0; r <= m; r++) {
        const i = (r % m) * stride, l = bar[i] * side;
        const x = t.x[i] - t.ty[i] * l, y = t.y[i] + t.tx[i] * l, z = t.z[i] + t.camber[i] * l;
        let fast = 0; for (let d = 0; d < 40; d += 8) fast = Math.max(fast, Math.abs(t.k[mod(i - d, t.n)]) * +(Math.sign(t.k[mod(i - d, t.n)]) !== side));
        const wrapped = fast > 1 / 110;
        const c = wrapped ? ((r >> 1) % 2 ? red : white) : steel;
        for (const [h, cc] of [[-0.5, dark], [0.32, dark], [0.34, c], [1.05, c]] as const) { pos.push(x, z + h, -y); col.push(cc.r, cc.g, cc.b); }
      }
      for (let r = 0; r < m; r++) for (let q = 0; q < 3; q++) { const a = base + r * 4 + q; idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    g.setIndex(idx); g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.15 }));
    mesh.castShadow = mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  private at(t: Track, i: number, l: number) {
    i = mod(i, t.n);
    const o = new THREE.Object3D();
    o.position.set(t.x[i] - t.ty[i] * l, t.z[i] + t.camber[i] * l, -(t.y[i] + t.tx[i] * l));
    o.rotation.y = Math.atan2(-t.tx[i], t.ty[i]); // local -z points along the lap
    return o;
  }

  private boards(t: Track) {
    for (const c of t.corners) {
      const apex = Math.round(c.s / t.ds);
      let top = 0; for (let d = 0; d < 110; d++) top = Math.max(top, t.speed[mod(apex - d, t.n)]);
      if (top - c.speed < 22) continue;
      let turnIn = apex; while (apex - turnIn < 80 && Math.abs(t.k[mod(turnIn, t.n)]) > 0.003) turnIn--;
      const side = c.left ? -1 : 1;
      for (const m of [150, 100, 50]) {
        const i = mod(turnIn - Math.round(m / t.ds), t.n), o = this.at(t, i, side * (t.half + 3.4));
        const cv = document.createElement('canvas'); cv.width = 128; cv.height = 96;
        const g = cv.getContext('2d')!; g.fillStyle = '#f2f1ea'; g.fillRect(0, 0, 128, 96); g.fillStyle = '#15181a'; g.font = '700 70px "Barlow Condensed", sans-serif';
        g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(m), 64, 52);
        const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
        const face = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.1), new THREE.MeshStandardMaterial({ map: tex, side: THREE.DoubleSide }));
        face.position.y = 1.15; face.castShadow = true;
        o.add(face); this.group.add(o);
      }
    }
  }

  private startGantry(t: Track) {
    const o = this.at(t, 0, 0), parts: THREE.BufferGeometry[] = [], w = t.half + 3.2;
    for (const x of [-w, w]) parts.push(paint(new THREE.BoxGeometry(0.5, 8.5, 0.5).translate(x, 3.6, 0), 0x2b3033));
    parts.push(paint(new THREE.BoxGeometry(w * 2 + 0.5, 1.5, 0.6).translate(0, 7.4, 0), 0x1d2426));
    for (let k = -2; k <= 2; k++) parts.push(paint(new THREE.BoxGeometry(0.75, 1, 0.12).translate(k * 1.25, 6.1, 0.3), 0x0d0f10), paint(new THREE.CircleGeometry(0.27, 16).translate(k * 1.25, 6.1, 0.4), 0xe0301e));
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, matte); mesh.castShadow = true;
    o.add(mesh); this.group.add(o);
  }

  // Seats and people down the start straight.
  private stands(t: Track) {
    const side = -1, parts: THREE.BufferGeometry[] = [];
    const people = [0xd8402e, 0xe9e5da, 0x2d5f93, 0xe0a72c, 0x2b2f33, 0x8a9a94, 0x5d8f57];
    const rows = 11, wide = 26;
    for (let r = 0; r < rows; r++) {
      parts.push(paint(new THREE.BoxGeometry(wide, 0.9, 0.95).translate(0, r * 0.62 + 0.9, r * 0.95), 0xa9aca6));
      for (let k = 0; k < 40; k++) if (rnd(r, k) < 0.8) parts.push(paint(new THREE.BoxGeometry(0.42, 0.75, 0.35).translate((k - 19.5) * 0.63, r * 0.62 + 1.7, r * 0.95), people[Math.floor(rnd(k, r) * 7)]));
    }
    parts.push(paint(new THREE.BoxGeometry(wide, 0.18, 12).rotateX(-0.09).translate(0, 11.4, 5.4), 0xe8e6de));
    for (const x of [-wide / 2 + 0.5, wide / 2 - 0.5]) parts.push(paint(new THREE.BoxGeometry(0.3, 12, 0.3).translate(x, 5.4, 10.6), 0x3a4144));
    parts.push(paint(new THREE.BoxGeometry(wide, 7, 0.25).translate(0, 3.9, 10.9), 0x59636a));
    const g = mergeGeometries(parts)!;
    for (let k = -4; k <= 4; k++) {
      const i = mod(Math.round((k * 29) / t.ds), t.n);
      if (Math.abs(t.k[i]) > 0.0006 || t.barR[i] < t.half + 14) continue;
      const o = this.at(t, i, side * (t.barR[i] + 3));
      o.rotation.y += Math.PI / 2;
      const mesh = new THREE.Mesh(g, matte); mesh.castShadow = mesh.receiveShadow = true;
      o.add(mesh); this.group.add(o);
    }
  }
}
