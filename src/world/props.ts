import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sectionHeight, type Track } from '../core/track.ts';
import { ASSUME } from '../core/runoff.ts';
import { STAND_DEPTH, STAND_ROWS, placeStands, type Stand } from '../core/stands.ts';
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
// Catch fence: posts and mesh, fading to a haze once the wires are finer than a pixel.
const fence = new THREE.ShaderMaterial({
  transparent: true, depthWrite: false, side: THREE.DoubleSide,
  vertexShader: 'varying vec2 vUv; varying float vD; void main(){ vUv=uv; vec4 p=modelViewMatrix*vec4(position,1.); vD=-p.z; gl_Position=projectionMatrix*p; }',
  fragmentShader: `varying vec2 vUv; varying float vD;
    float wire(float x,float s,float t){ float w=fwidth(x)*.7+.0001; float d=abs(fract(x/s-.5)-.5)*s; return mix(1.-smoothstep(t,t+w,d),min(1.,2.*t/s),smoothstep(s*.25,s*.6,w)); }
    void main(){ float a=max(wire(vUv.x,4.,.045)*.95,max(wire(vUv.x,.16,.003),wire(vUv.y,.16,.003))*.6);
      a=max(a,.9*(1.-smoothstep(.0,.05,abs(vUv.y-3.86)))); gl_FragColor=vec4(vec3(.36,.39,.4),a*(1.-smoothstep(250.,600.,vD))); }`,
});

export class Props {
  group = new THREE.Group();
  stands: Stand[] = [];
  private terrain: Terrain;
  private open: (x: number, y: number) => number;
  constructor(terrain: Terrain, open: (x: number, y: number) => number) { this.terrain = terrain; this.open = open; }

  clear() {
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !shapes.includes(m.geometry as never) && m.geometry !== mainStand && m.geometry !== openStand) m.geometry.dispose(); if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
    this.group.clear();
  }

  update(t: Track, carver: Carver, count: number) {
    this.clear();
    this.stands = placeStands(t, carver.coarse(), (x, y) => this.terrain.inside(x, y, 40), count);
    this.trees(t, carver);
    this.barriers(t);
    this.boards(t);
    this.startGantry(t);
    this.buildStands();
  }

  // Trees come down where they would stand between a grandstand and the track it looks at.
  private clearings(t: Track) {
    const N = 240, turn = Math.PI * 2;
    const views = this.stands.map((g) => {
      const bins: [number, number][][] = Array.from({ length: N }, () => []), eye = g.h + 8, step = Math.floor(t.n / g.sees.length);
      g.sees.forEach((on, q) => { if (!on) return; const i = q * step, dx = t.x[i] - g.x, dy = t.y[i] - g.y, D = Math.hypot(dx, dy), b = Math.floor((mod(Math.atan2(dy, dx), turn) / turn) * N); for (let e = -1; e <= 1; e++) bins[mod(b + e, N)].push([D, (t.z[i] - eye) / D]); });
      return { g, bins, eye };
    });
    return (x: number, y: number, top: number) => views.some(({ g, bins, eye }) => {
      const dx = x - g.x, dy = y - g.y, d = Math.hypot(dx, dy); if (d < 36) return true;
      return bins[Math.floor((mod(Math.atan2(dy, dx), turn) / turn) * N) % N].some(([D, m]) => D > d && eye + m * d < top);
    });
  }

  private trees(t: Track, carver: Carver) {
    const blocks = this.clearings(t);
    const T = this.terrain, step = 12, cell = 240;
    const bins = new Map<string, { m: THREE.Matrix4[]; c: THREE.Color[] }>();
    const s: GroundSample = { h: 0, corridor: 0, earth: 0, dist: 0 };
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < t.n; i++) { x0 = Math.min(x0, t.x[i]); x1 = Math.max(x1, t.x[i]); y0 = Math.min(y0, t.y[i]); y1 = Math.max(y1, t.y[i]); }
    const q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0);
    for (let a = Math.floor((x0 - 320) / step); a * step < x1 + 320; a++) for (let b = Math.floor((y0 - 320) / step); b * step < y1 + 320; b++) {
      const x = (a + rnd(a, b) * 0.9) * step, y = (b + rnd(b, a + 9) * 0.9) * step;
      if (!T.inside(x, y, 15)) continue;
      const r = rnd(a * 3, b * 7);
      const h0 = T.sample(x, y), slope = Math.hypot(T.sample(x + 8, y) - h0, T.sample(x, y + 8) - h0) / 8;
      const wood = Math.min(1, slope * 3.2) * 0.8 + (1 - this.open(x, y)) * 0.45;
      const close = carver.reaches(x, y, 60);
      if (r > wood * (close ? 1 : 0.55) + 0.006) continue;
      carver.sample(x, y, s);
      if (s.corridor > 0.02 || s.earth > 0.35) continue;
      if (blocks(x, y, s.h + 12)) continue;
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

  // Plain steel where cars would only glance along it, thick belted tyre walls where they would hit it hard.
  private barriers(t: Track) {
    const pos: number[] = [], col: number[] = [], idx: number[] = [], net: number[] = [], nuv: number[] = [], nidx: number[] = [];
    const steel = new THREE.Color(0xa3aaac), dark = new THREE.Color(0x3a4042), red = new THREE.Color(0xb3261c), white = new THREE.Color(0xe4e4de), tyre = new THREE.Color(0x1c1e1f);
    for (const side of [1, -1]) {
      const bar = side > 0 ? t.barL : t.barR, hits = (side > 0 ? t.runoff!.left : t.runoff!.right).hit, base = pos.length / 3, nb = net.length / 3, stride = 2, m = Math.floor(t.n / stride);
      for (let r = 0; r <= m; r++) {
        const i = (r % m) * stride; let hard = 0; for (let d = -10; d <= 10; d += 1) hard = Math.max(hard, hits[mod(i + d, t.n)]);
        const soft = hard > ASSUME.plain, deep = soft ? 1.5 : 0.15, belt = (r >> 2) % 2 ? red : white;
        const put = (l: number, h: number, c: THREE.Color) => { const q = l * side; pos.push(t.x[i] - t.ty[i] * q, sectionHeight(t, i, q) + h, -(t.y[i] + t.tx[i] * q)); col.push(c.r, c.g, c.b); };
        const b = bar[i];
        put(b, -0.4, soft ? tyre : dark); put(b, 0.3, soft ? tyre : dark); put(b, 0.32, soft ? belt : steel); put(b, 0.78, soft ? belt : steel); put(b, 0.8, soft ? tyre : steel); put(b, 1.08, soft ? tyre : steel); put(b + deep, 1.08, soft ? tyre : steel); put(b + deep, -0.4, dark);
        for (const h of [0.9, 3.4, 3.9]) { const q = (b + 1.7 - (h > 3.5 ? 0.45 : 0)) * side; net.push(t.x[i] - t.ty[i] * q, sectionHeight(t, i, q) + h, -(t.y[i] + t.tx[i] * q)); nuv.push(r * stride * t.ds, h); }
        if (r < m) { for (let q = 0; q < 7; q++) { const a = base + r * 8 + q; idx.push(a, a + 1, a + 8, a + 1, a + 9, a + 8); } for (let q = 0; q < 2; q++) { const a = nb + r * 3 + q; nidx.push(a, a + 1, a + 3, a + 1, a + 4, a + 3); } }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
    const mesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6, metalness: 0.1, flatShading: true }));
    mesh.castShadow = mesh.receiveShadow = true; this.group.add(mesh);
    const f = new THREE.BufferGeometry();
    f.setAttribute('position', new THREE.Float32BufferAttribute(net, 3)); f.setAttribute('uv', new THREE.Float32BufferAttribute(nuv, 2)); f.setIndex(nidx); f.computeVertexNormals();
    this.group.add(new THREE.Mesh(f, fence));
  }

  private at(t: Track, i: number, l: number) {
    i = mod(i, t.n);
    const o = new THREE.Object3D();
    o.position.set(t.x[i] - t.ty[i] * l, sectionHeight(t, i, l), -(t.y[i] + t.tx[i] * l));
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
        const i = mod(turnIn - Math.round(m / t.ds), t.n), o = this.at(t, i, side * Math.min(t.half + 7, (side > 0 ? t.barL : t.barR)[i] - 1.2));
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

  private buildStands() {
    for (const s of this.stands) {
      const mesh = new THREE.Mesh(s.main ? mainStand : openStand, matte);
      mesh.position.set(s.x, s.h, -s.y); mesh.rotation.y = s.face - Math.PI / 2; // local +z runs back from the track
      mesh.castShadow = mesh.receiveShadow = true; this.group.add(mesh);
    }
  }
}
// Tiered seating with a crowd. Only the main stand has a roof.
function standShape(roof: boolean) {
  const parts: THREE.BufferGeometry[] = [], wide = 44, rise = 0.6, run = 0.95;
  const people = [0xd8402e, 0xe9e5da, 0x2d5f93, 0xe0a72c, 0x2b2f33, 0x8a9a94, 0x5d8f57, 0xc9d4d6];
  for (let r = 0; r < STAND_ROWS; r++) {
    const y = 1.6 + r * rise, z = r * run;
    parts.push(paint(new THREE.BoxGeometry(wide, 0.7, run).translate(0, y - 0.35, z), 0xa4a8a3), paint(new THREE.BoxGeometry(wide - 1, 0.1, 0.4).translate(0, y + 0.4, z + 0.1), 0x34607f));
    for (let k = 0; k < 66; k++) {
      if (k % 22 === 0 || rnd(r + (roof ? 40 : 0), k) > 0.82) continue; // aisles and empty seats
      const x = (k - 32.5) * 0.65, tall = rnd(k, r) * 0.12;
      parts.push(paint(new THREE.BoxGeometry(0.42, 0.55, 0.3).translate(x, y + 0.7 + tall, z + 0.1), people[Math.floor(rnd(k, r * 3) * 8)]), paint(new THREE.BoxGeometry(0.2, 0.24, 0.2).translate(x, y + 1.1 + tall, z + 0.1), [0xd9a988, 0x8a5a3c, 0xe5bd9c, 0x2a2320][Math.floor(rnd(k * 7, r) * 4)]));
    }
  }
  const back = STAND_ROWS * run, top = 1.6 + STAND_ROWS * rise;
  parts.push(paint(new THREE.BoxGeometry(wide, top + 13, 0.25).translate(0, (top + 1) / 2 - 6, back), 0x59636a), paint(new THREE.BoxGeometry(wide, 13.5, 0.3).translate(0, -5.6, -0.5), 0x8b9090));
  for (const s of [-1, 1]) for (let r = 0; r < STAND_ROWS; r += 2) { const h = 1.6 + r * rise + 13; parts.push(paint(new THREE.BoxGeometry(0.2, h, run * 2).translate(s * wide / 2, h / 2 - 13, r * run + run / 2), 0x6d767a)); }
  if (roof) {
    parts.push(paint(new THREE.BoxGeometry(wide + 1, 0.25, STAND_DEPTH + 1).rotateX(-0.07).translate(0, top + 4.2, back / 2 - 0.5), 0xe8e6de));
    for (let k = 0; k <= 4; k++) parts.push(paint(new THREE.BoxGeometry(0.35, 5.5, 0.35).translate((k / 4 - 0.5) * (wide - 0.5), top + 1.8, back - 0.4), 0x3a4144));
  } else for (let k = 0; k < 5; k++) parts.push(paint(new THREE.BoxGeometry(0.07, 4, 0.07).translate((k / 4 - 0.5) * wide, top + 2, back), 0xd7d9d5), paint(new THREE.BoxGeometry(1.7, 1, 0.04).translate((k / 4 - 0.5) * wide + 0.88, top + 3.5, back), [0xc92a1c, 0xf0ede2][k % 2]));
  return mergeGeometries(parts)!;
}
const mainStand = standShape(true), openStand = standShape(false);
