import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { sectionHeight, type Track } from '../core/track.ts';
import { runoffFigures } from '../core/runoff.ts';
import { MODULE, RISE, RUN, placeStands, rowsOf, type Stand } from '../core/stands.ts';
import { PIT, signed } from '../core/pits.ts';
import type { Terrain } from '../core/terrain.ts';
import { Carver, type GroundSample } from './ground.ts';
import { blockShape, buildPaddock, findPaddock, tyreShape, type Paddock } from './kartVenue.ts';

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
  paddock: Paddock | null = null;
  private terrain: Terrain;
  private open: (x: number, y: number) => number;
  constructor(terrain: Terrain, open: (x: number, y: number) => number) { this.terrain = terrain; this.open = open; }

  clear() {
    this.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !shapes.includes(m.geometry as never) && !standParts.includes(m.geometry) && m.geometry !== tyreShape && m.geometry !== blockShape) m.geometry.dispose(); if ((o as THREE.InstancedMesh).isInstancedMesh) (o as THREE.InstancedMesh).dispose(); });
    this.group.clear();
  }

  update(t: Track, carver: Carver, count: number) {
    this.clear();
    this.stands = placeStands(t, carver.coarse(), (x, y) => this.terrain.inside(x, y, 40), count);
    const kart = t.spec.kind === 'kart';
    this.paddock = kart ? findPaddock(t, carver, (x, y) => this.terrain.inside(x, y, 40), this.stands) : null;
    this.trees(t, carver);
    if (kart) this.kartBarriers(t); else this.barriers(t);
    if (this.paddock) this.group.add(buildPaddock(this.paddock, carver));
    this.boards(t);
    this.startGantry(t);
    this.buildStands();
    this.buildPits(t);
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
      const dx = x - g.x, dy = y - g.y, d = Math.hypot(dx, dy); if (d < 30 + g.width * 0.55) return true;
      return bins[Math.floor((mod(Math.atan2(dy, dx), turn) / turn) * N) % N].some(([D, m]) => D > d && eye + m * d < top);
    });
  }

  private trees(t: Track, carver: Carver) {
    const blocks = this.clearings(t), pad = this.paddock, kart = t.spec.kind === 'kart';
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
      if (r > wood * (close ? 1 : 0.55) + 0.006 + (kart && close ? 0.05 : 0)) continue; // planting round a kart track
      if (pad && Math.hypot(x - pad.x, y - pad.y) < pad.w / 2 + 6) continue;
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
    const plain = runoffFigures(t).plain;
    const pos: number[] = [], col: number[] = [], idx: number[] = [], net: number[] = [], nuv: number[] = [], nidx: number[] = [];
    const steel = new THREE.Color(0xa3aaac), dark = new THREE.Color(0x3a4042), red = new THREE.Color(0xb3261c), white = new THREE.Color(0xe4e4de), tyre = new THREE.Color(0x1c1e1f);
    for (const side of [1, -1]) {
      const bar = side > 0 ? t.barL : t.barR, hits = (side > 0 ? t.runoff!.left : t.runoff!.right).hit, base = pos.length / 3, nb = net.length / 3, stride = 2, m = Math.floor(t.n / stride);
      for (let r = 0; r <= m; r++) {
        const i = (r % m) * stride; let hard = 0; for (let d = -10; d <= 10; d += 1) hard = Math.max(hard, hits[mod(i + d, t.n)]);
        const soft = hard > plain, deep = soft ? 1.5 : 0.15, belt = (r >> 2) % 2 ? red : white;
        const put = (l: number, h: number, c: THREE.Color) => { const q = l * side; pos.push(t.x[i] - t.ty[i] * q, sectionHeight(t, i, q) + h, -(t.y[i] + t.tx[i] * q)); col.push(c.r, c.g, c.b); };
        const b = bar[i];
        put(b, -0.4, soft ? tyre : dark); put(b, 0.3, soft ? tyre : dark); put(b, 0.32, soft ? belt : steel); put(b, 0.78, soft ? belt : steel); put(b, 0.8, soft ? tyre : steel); put(b, 1.08, soft ? tyre : steel); put(b + deep, 1.08, soft ? tyre : steel); put(b + deep, -0.4, dark);
        for (const h of [0.9, 3.4, 3.9]) { const q = (b + 1.7 - (h > 3.5 ? 0.45 : 0)) * side; net.push(t.x[i] - t.ty[i] * q, sectionHeight(t, i, q) + h, -(t.y[i] + t.tx[i] * q)); nuv.push(r * stride * t.ds, h); }
        // Garages take the place of the barrier.
        const pit = t.pit, q0 = signed(t, i); if (pit?.side === side && q0 > pit.boxFrom && q0 < pit.boxTo - 4) continue;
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

  // Karts run between low plastic blocks, with banded tyre stacks round the outside of every corner.
  private kartBarriers(t: Track) {
    const tyres: THREE.Matrix4[] = [], bands: THREE.Color[] = [], blocks: THREE.Matrix4[] = [], paints: THREE.Color[] = [];
    const red = new THREE.Color(0xc4281c), white = new THREE.Color(0xe9e7de), black = new THREE.Color(0x25282a), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
    for (const side of [1, -1]) {
      const bar = side > 0 ? t.barL : t.barR, soft = new Uint8Array(t.n);
      for (const c of t.corners) if (c.left === side < 0) for (let m = -8; m <= 18; m += t.ds) soft[mod(Math.round((c.s + m) / t.ds), t.n)] = 1;
      const at = (i: number, l: number) => [t.x[i] - t.ty[i] * l * side, sectionHeight(t, i, l * side), -(t.y[i] + t.tx[i] * l * side)];
      let gone = 0, k = 0;
      for (let i = 0; i < t.n; i++) {
        const a = at(i, bar[i]), b = at((i + 1) % t.n, bar[(i + 1) % t.n]), len = Math.hypot(b[0] - a[0], b[2] - a[2]), step = soft[i] ? 0.62 : 1.5; if (len < 0.01) continue;
        const q = new THREE.Quaternion().setFromAxisAngle(up, Math.atan2(a[2] - b[2], b[0] - a[0]));
        for (; gone < len; gone += step, k++) {
          const f = gone / len, back = soft[i] ? 0.3 : 0.2, p = new THREE.Vector3(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f);
          const nx = -t.ty[i] * side, ny = t.tx[i] * side; p.x += nx * back; p.z -= ny * back;
          if (soft[i]) { tyres.push(new THREE.Matrix4().compose(p, q, one)); bands.push((k >> 2) % 3 === 0 ? red : (k >> 2) % 3 === 1 ? white : black); }
          else { blocks.push(new THREE.Matrix4().compose(p, q, one)); paints.push(k % 2 ? red : white); }
        }
        gone -= len;
      }
    }
    for (const [shape, m, c] of [[tyreShape, tyres, bands], [blockShape, blocks, paints]] as const) {
      const mesh = new THREE.InstancedMesh(shape, matte, m.length); m.forEach((v, i) => { mesh.setMatrixAt(i, v); mesh.setColorAt(i, c[i]); });
      mesh.castShadow = mesh.receiveShadow = true; mesh.computeBoundingSphere(); this.group.add(mesh);
    }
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
    const kart = t.spec.kind === 'kart', size = kart ? 0.5 : 1, o = this.at(t, 0, 0), parts: THREE.BufferGeometry[] = [], w = (kart ? Math.max(t.barL[0], t.barR[0]) + 0.9 : t.half + 2.3) / size;
    for (const x of [-w, w]) parts.push(paint(new THREE.BoxGeometry(0.5, 8.5, 0.5).translate(x, 3.6, 0), 0x2b3033));
    parts.push(paint(new THREE.BoxGeometry(w * 2 + 0.5, 1.5, 0.6).translate(0, 7.4, 0), 0x1d2426));
    for (let k = -2; k <= 2; k++) parts.push(paint(new THREE.BoxGeometry(0.75, 1, 0.12).translate(k * 1.25, 6.1, 0.3), 0x0d0f10), paint(new THREE.CircleGeometry(0.27, 16).translate(k * 1.25, 6.1, 0.4), 0xe0301e));
    const mesh = new THREE.Mesh(mergeGeometries(parts)!, matte); mesh.castShadow = true; mesh.scale.setScalar(size);
    o.add(mesh); this.group.add(o);
  }

  private buildStands() {
    for (const s of this.stands) {
      const g = new THREE.Group(); g.position.set(s.x, s.h, -s.y); g.rotation.y = s.face - Math.PI / 2; // local +z runs back from the track
      const seats = new THREE.InstancedMesh(standParts[s.main ? 0 : s.small ? 4 : 1], matte, s.modules), at = new THREE.Matrix4();
      for (let k = 0; k < s.modules; k++) seats.setMatrixAt(k, at.makeTranslation((k - (s.modules - 1) / 2) * MODULE, 0, 0));
      seats.castShadow = seats.receiveShadow = true; g.add(seats);
      const ends = new THREE.Mesh(standParts[s.main ? 2 : s.small ? 5 : 3], matte); ends.castShadow = true; ends.position.x = s.width / 2; g.add(ends);
      const other = new THREE.Mesh(standParts[s.main ? 2 : s.small ? 5 : 3], matte); other.position.x = -s.width / 2; g.add(other);
      this.group.add(g);
    }
  }

  // Pit wall, garages, race control and the paddock behind.
  private buildPits(t: Track) {
    const p = t.pit; if (!p) return;
    const put = (geo: THREE.BufferGeometry, s: number, l: number, mat: THREE.Material = matte) => {
      const o = this.at(t, Math.round(s / t.ds), l * p.side); if (p.side > 0) o.rotation.y += Math.PI; // local +x runs away from the track
      const m = new THREE.Mesh(geo, mat); m.castShadow = m.receiveShadow = true; o.add(m); this.group.add(o); return o;
    };
    const front = p.wallAt + 0.4 + 1.8 + 12;
    // Wall: solid concrete with a fence above, for as long as the lane runs beside it.
    const pos: number[] = [], idx: number[] = [], net: number[] = [], uv: number[] = [], nidx: number[] = []; let r = 0;
    for (let q = Math.ceil(p.from / t.ds); q * t.ds < p.to; q += 2) {
      const i = mod(q, t.n); if (!p.wall[i]) continue;
      const v = (d: number, h: number) => { const l = d * p.side; return [t.x[i] - t.ty[i] * l, sectionHeight(t, i, l) + h, -(t.y[i] + t.tx[i] * l)]; };
      pos.push(...v(p.wallAt, -0.3), ...v(p.wallAt, 1.15), ...v(p.wallAt + 0.4, 1.15), ...v(p.wallAt + 0.4, -0.3)); net.push(...v(p.wallAt + 0.2, 1.1), ...v(p.wallAt + 0.2, 3.3)); uv.push(q * t.ds, 1.1, q * t.ds, 3.3);
      if (r) { for (let k = 0; k < 3; k++) { const a = (r - 1) * 4 + k; idx.push(a, a + 1, a + 4, a + 1, a + 5, a + 4); } const b = (r - 1) * 2; nidx.push(b, b + 1, b + 2, b + 1, b + 3, b + 2); } r++;
    }
    const geo = (a: number[], ix: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(a, 3)); g.setIndex(ix); g.computeVertexNormals(); return g; };
    const wall = new THREE.Mesh(geo(pos, idx), new THREE.MeshStandardMaterial({ color: 0xc9cbc6, roughness: 0.85, side: THREE.DoubleSide })); wall.castShadow = wall.receiveShadow = true; this.group.add(wall);
    const ng = geo(net, nidx); ng.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); this.group.add(new THREE.Mesh(ng, fence));
    // One bay per team.
    const L = PIT.team, deep = PIT.garage;
    for (let k = 0; k < p.teams; k++) {
      const s = p.boxFrom + 7 + (k + 0.5) * L, c = TEAMS[k % TEAMS.length], b: THREE.BufferGeometry[] = [], box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) => b.push(paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex));
      box(deep, 13, L, deep / 2 + 1.2, -6.4, 0, 0x8d9293);                          // footing, for sloping straights
      box(deep - 1.5, 4.6, L, deep / 2 + 1.9, 2.3, 0, 0xd9dad5);                    // ground floor
      for (const z of [-6.6, 0, 6.6]) { box(0.3, 3.5, 5.6, 1.05, 1.75, z, 0x17191b); box(0.34, 0.45, 5.6, 1.0, 3.75, z, c); }
      box(0.4, 0.75, L - 0.3, 0.95, 4.5, 0, 0x22272a);
      box(deep - 5, 3.6, L, deep / 2 + 3.6, 6.7, 0, 0x2d4450); for (let z = -10; z <= 10; z += 4) box(0.2, 3.6, 0.22, 3.5, 6.7, z, 0xd9dad5);
      box(4.4, 0.25, L, 2.4, 4.95, 0, 0xb9bbb6); box(0.08, 1, L, 0.35, 5.5, 0, 0x9fb4bd); // terrace over the garages
      box(deep + 2.6, 0.45, L + 0.02, deep / 2 + 0.6, 8.75, 0, 0xf0efe9);
      for (let q = 0; q < 14; q++) if (rnd(q, k) < 0.75) box(0.4, 1.7, 0.45, 1 + rnd(k, q) * 1.6, 5.9, (q - 6.5) * 1.5, [0xd8402e, 0x2d5f93, 0xe9e5da, 0x2b2f33][Math.floor(rnd(q * 3, k) * 4)]);
      put(mergeGeometries(b)!, s, front);
      // Team stand on the pit wall
      const w: THREE.BufferGeometry[] = [paint(new THREE.BoxGeometry(1.5, 0.12, 5).translate(0.1, 2.9, 0), 0x1b1e20), paint(new THREE.BoxGeometry(0.25, 0.9, 5).translate(-0.55, 1.5, 0), c), paint(new THREE.BoxGeometry(0.5, 0.1, 5).translate(-0.2, 1.05, 0), 0x2b2f33)];
      for (const z of [-2.3, 2.3]) w.push(paint(new THREE.BoxGeometry(0.1, 2.9, 0.1).translate(0.7, 1.45, z), 0x2b2f33));
      for (let q = 0; q < 4; q++) w.push(paint(new THREE.BoxGeometry(0.4, 0.8, 0.42).translate(0.35, 1.1, (q - 1.5) * 1.05), c), paint(new THREE.BoxGeometry(0.24, 0.26, 0.24).translate(0.35, 1.65, (q - 1.5) * 1.05), 0x2a2320));
      put(mergeGeometries(w)!, s, p.wallAt + 1.35);
      // Transporters backed up behind the garage, then the team's hospitality unit
      if (p.depth > 55) { const v: THREE.BufferGeometry[] = []; for (const z of [-4.6, 0, 4.6]) v.push(paint(new THREE.BoxGeometry(13, 3.1, 2.6).translate(7, 2.2, z), z ? c : 0xe8e8e3), paint(new THREE.BoxGeometry(2.3, 2.9, 2.5).translate(15, 1.75, z), 0x23282b), paint(new THREE.BoxGeometry(12, 0.9, 2.2).translate(7, 0.45, z), 0x141617)); put(mergeGeometries(v)!, s, front + deep + 3); }
      if (p.depth > 80) { const v = [paint(new THREE.BoxGeometry(11, 3.6, 15).translate(5.5, 1.8, 0), 0x2d4450), paint(new THREE.BoxGeometry(11.6, 0.5, 15.8).translate(5.5, 3.8, 0), c), paint(new THREE.BoxGeometry(9.5, 3.2, 14).translate(6.2, 5.6, 0), 0xe6e6e0), paint(new THREE.BoxGeometry(9.7, 1.4, 14.2).translate(6.2, 5.7, 0), 0x2d4450), paint(new THREE.BoxGeometry(10.4, 0.35, 14.8).translate(6, 7.4, 0), 0xf3f2ec)]; put(mergeGeometries(v)!, s, front + deep + 28); }
    }
    // Race control at the pit exit end
    const tower: THREE.BufferGeometry[] = [paint(new THREE.BoxGeometry(15, 24, 6.4).translate(8.5, 3, 0), 0xe6e6e0)];
    for (let f = 0; f < 4; f++) tower.push(paint(new THREE.BoxGeometry(15.3, 1.7, 6.7).translate(8.5, 2.2 + f * 3.5, 0), 0x22343d));
    tower.push(paint(new THREE.BoxGeometry(17.5, 0.5, 8).translate(8, 15.2, 0), 0xc92a1c));
    put(mergeGeometries(tower)!, p.boxTo - 3.4, front);
    // Paddock fence
    const fp: number[] = [], fu: number[] = [], fi: number[] = [], line: [number, number][] = [];
    const far = t.half + p.depth - 0.5; line.push([p.boxFrom - 11, front + 1]); for (let d = front + 6; d < far; d += 6) line.push([p.boxFrom - 11, d]);
    for (let s = p.boxFrom - 11; s < p.boxTo + 11; s += 6) line.push([s, far]); for (let d = far; d > front + 1; d -= 6) line.push([p.boxTo + 11, d]); line.push([p.boxTo + 11, front + 1]);
    line.forEach(([s, d], q) => { const i = mod(Math.round(s / t.ds), t.n), l = d * p.side; for (const h of [0, 2.4]) { fp.push(t.x[i] - t.ty[i] * l, sectionHeight(t, i, l) + h, -(t.y[i] + t.tx[i] * l)); fu.push(q * 6, h); } if (q) { const a = q * 2 - 2; fi.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); } });
    const fg = geo(fp, fi); fg.setAttribute('uv', new THREE.Float32BufferAttribute(fu, 2)); this.group.add(new THREE.Mesh(fg, fence));
  }
}
const TEAMS = [0xc92a1c, 0x1f4f8f, 0x1d8f7a, 0xe07a1f, 0x20262b, 0x2f7fd0, 0x3d8f3a, 0xd9b21d, 0x7a2f8f, 0xb8bec2, 0xd4487a];

// Seating in 22 m lengths, so stands can be as long as the view deserves. The main stand has two tiers and a roof.
function people(rows: number, y: (r: number) => number, z: (r: number) => number, seed: number) {
  const pos: number[] = [], col: number[] = [], c = new THREE.Color(), shirts = [0xd8402e, 0xe9e5da, 0x2d5f93, 0xe0a72c, 0x2b2f33, 0x8a9a94, 0x5d8f57, 0xc9d4d6], skin = [0xd9a988, 0x8a5a3c, 0xe5bd9c, 0x2a2320];
  // Everything but the underside.
  const lump = (x: number, y0: number, z0: number, w: number, h: number, d: number, hex: number) => {
    c.set(hex); const q = (a: number[][]) => { for (const k of [0, 1, 2, 0, 2, 3]) { pos.push(...a[k]); col.push(c.r, c.g, c.b); } }, l = x - w / 2, r = x + w / 2, t = y0 + h, b = z0 + d;
    q([[r, y0, z0], [l, y0, z0], [l, t, z0], [r, t, z0]]); q([[r, t, z0], [l, t, z0], [l, t, b], [r, t, b]]); q([[l, y0, b], [r, y0, b], [r, t, b], [l, t, b]]);
    q([[l, y0, z0], [l, y0, b], [l, t, b], [l, t, z0]]); q([[r, y0, b], [r, y0, z0], [r, t, z0], [r, t, b]]);
  };
  for (let r = 0; r < rows; r++) for (let k = 0; k < 32; k++) {
    if (k === 0 || k === 31 || rnd(r + seed, k) > 0.84) continue;
    const x = (k - 15.5) * 0.66, tall = rnd(k, r + seed) * 0.12;
    lump(x, y(r) + 0.42 + tall, z(r) + 0.1, 0.44, 0.58, 0.3, shirts[Math.floor(rnd(k, r * 3 + seed) * 8)]); lump(x, y(r) + 1 + tall, z(r) + 0.14, 0.2, 0.24, 0.2, skin[Math.floor(rnd(k * 7, r + seed) * 4)]);
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
function standShape(main: boolean, small = false) {
  const rows = rowsOf({ main, small }), low = small ? 0.5 : 1.8, split = main ? 16 : rows, W = MODULE, parts: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) => parts.push(paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex));
  // The upper tier starts above a concourse, so its front row sees over the lower one.
  const y = (r: number) => low + r * RISE + (r >= split ? 3.4 : 0), z = (r: number) => r * RUN;
  for (let r = 0; r < rows; r++) { box(W, 0.6, RUN, 0, y(r) - 0.3, z(r) + RUN / 2, 0xa9ada8); box(W - 1.2, 0.09, 0.4, 0, y(r) + 0.4, z(r) + 0.3, 0x34607f); }
  parts.push(people(rows, y, z, main ? 50 : 0));
  const back = rows * RUN, top = y(rows - 1);
  if (small) { // open frame: posts and a back rail
    box(W, 3, 0.1, 0, -1, -0.05, 0x8f9493); box(W, 0.08, 0.08, 0, top + 1.1, back, 0xd7d9d5); box(W, 0.5, 0.06, 0, top + 0.6, back, 0xc4281c);
    for (let k = -5; k <= 5; k++) box(0.09, top + 4, 0.09, k * 2.15, top / 2 - 0.9, back, 0x87929a);
    return mergeGeometries(parts)!;
  }
  box(W, 13.8, 0.3, 0, -5.1, -0.2, 0x8f9493); box(W, top + 14, 0.3, 0, (top + 14) / 2 - 13, back + 0.1, 0x5b656b);
  if (main) {
    box(W, 3.2, 0.3, 0, y(split - 1) + 2, z(split) - 0.1, 0x22343d); box(W, 0.9, 0.12, 0, y(split) + 0.3, z(split) - 0.3, 0xf0ede2);
    parts.push(paint(new THREE.BoxGeometry(W, 0.4, back * 0.92).rotateX(-0.09).translate(0, top + 5.6, back * 0.56), 0xf0efe9), paint(new THREE.BoxGeometry(W, 1, 0.3).translate(0, top + 4.6, back * 0.1), 0xc92a1c));
    for (const x of [-W / 2, 0]) { box(0.45, 7.5, 0.6, x, top + 3, back - 0.4, 0x3a4144); parts.push(paint(new THREE.BoxGeometry(0.25, 0.5, back * 0.9).rotateX(-0.09).translate(x, top + 6.1, back * 0.56), 0x3a4144)); }
    for (let k = -3; k <= 3; k++) box(0.25, top - 2, 0.35, k * 3.1, top / 2 - 1, back + 0.35, 0x87929a);
  } else { box(W, 1, 0.08, 0, top + 1, back, 0xd7d9d5); for (const [x, c] of [[-W / 4, 0xc92a1c], [W / 4, 0xf0ede2]]) { box(0.08, 4.5, 0.08, x, top + 2.2, back, 0xd7d9d5); box(2, 1.2, 0.04, x + 1, top + 3.8, back, c); } }
  return mergeGeometries(parts)!;
}
// Side walls that close off each end.
function standEnd(main: boolean, small = false) {
  const rows = rowsOf({ main, small }), back = rows * RUN, low = small ? 0.5 : 1.8, skirt = small ? -2.5 : -12, top = low + rows * RISE + (main ? 3.4 : 0), s = new THREE.Shape();
  s.moveTo(0, skirt); s.lineTo(back, skirt); s.lineTo(back, top); s.lineTo(0, low + 0.2); s.closePath();
  return paint(new THREE.ExtrudeGeometry(s, { depth: 0.3, bevelEnabled: false }).rotateY(-Math.PI / 2).translate(0.15, 0, 0), 0x6d767a);
}
const standParts = [standShape(true), standShape(false), standEnd(true), standEnd(false), standShape(false, true), standEnd(false, true)];
