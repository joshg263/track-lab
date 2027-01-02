import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { Stand } from '../core/stands.ts';
import type { Track } from '../core/track.ts';
import type { Carver, GroundSample } from './ground.ts';

// What a kart track has in place of pits and garages: a club paddock. It is scenery, with no lane to drive.
const painted = (g: THREE.BufferGeometry, hex: number) => {
  const c = new THREE.Color(hex), n = g.attributes.position.count, a = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3);
  g.setAttribute('color', new THREE.BufferAttribute(a, 3)); g.deleteAttribute('uv'); return g.index ? g.toNonIndexed() : g;
};
const block = (w: number, h: number, d: number, x: number, y: number, z: number, hex: number) => painted(new THREE.BoxGeometry(w, h, d).translate(x, y, z), hex);

// Four tyres high. White takes the instance colour, so the middle pair is the painted band.
export const tyreShape = mergeGeometries([0, 1, 2, 3].map((k) => painted(new THREE.CylinderGeometry(0.29, 0.29, 0.17, 10).translate(0, 0.07 + k * 0.19, 0), k === 1 || k === 2 ? 0xffffff : 0x1b1d1e)).concat(painted(new THREE.CylinderGeometry(0.24, 0.24, 0.72, 8).translate(0, 0.34, 0), 0x0d0e0f)))!;
export const blockShape = mergeGeometries([block(1.46, 0.3, 0.42, 0.73, 0.13, 0, 0xffffff), block(1.46, 0.3, 0.26, 0.73, 0.43, 0, 0xffffff)])!;

const W = 52, D = 20;
export interface Paddock { x: number; y: number; tx: number; ty: number; w: number }

// The flattest clear patch beside the start straight.
export function findPaddock(t: Track, carver: Carver, inside: (x: number, y: number) => boolean, stands: Stand[]): Paddock | null {
  const s: GroundSample = { h: 0, corridor: 0, earth: 0, dist: 0 }; let best: Paddock | null = null, least = 3.2;
  for (let along = -90; along <= 60; along += 10) for (const side of [1, -1]) for (const gap of [5, 9, 14]) {
    const i = (((Math.round(along / t.ds)) % t.n) + t.n) % t.n, bar = side > 0 ? t.barL[i] : t.barR[i], l = (bar + gap + D / 2) * side;
    const p = { x: t.x[i] - t.ty[i] * l, y: t.y[i] + t.tx[i] * l, tx: t.tx[i], ty: t.ty[i], w: W }; let lo = 1e9, hi = -1e9, ok = true;
    for (let a = -W / 2; ok && a <= W / 2; a += W / 8) for (let b = -D / 2; b <= D / 2; b += D / 4) {
      const x = p.x + p.tx * a - p.ty * b, y = p.y + p.ty * a + p.tx * b; if (!inside(x, y)) { ok = false; break; }
      for (let j = 0; j < t.n && ok; j += 2) if (Math.hypot(x - t.x[j], y - t.y[j]) < Math.max(t.barL[j], t.barR[j]) + 4) ok = false;
      carver.sample(x, y, s); lo = Math.min(lo, s.h); hi = Math.max(hi, s.h);
    }
    if (!ok || stands.some((g) => Math.hypot(g.x - p.x, g.y - p.y) < g.width / 2 + W / 2 + 6)) continue;
    const score = hi - lo + Math.abs(along + 20) * 0.01 + gap * 0.03; if (score < least) { least = score; best = p; }
  }
  return best;
}

const COLORS = [0xc92a1c, 0x1f4f8f, 0xe0a72c, 0x1d8f7a, 0xe07a1f];
function parkedKart(hex: number, x: number, z: number, turn: number) {
  const b = [block(0.62, 0.05, 1.5, 0, 0.09, 0, 0x8d9498), block(0.24, 0.17, 0.72, -0.5, 0.17, 0.05, hex), block(0.24, 0.17, 0.72, 0.5, 0.17, 0.05, hex), block(0.95, 0.17, 0.22, 0, 0.16, -0.92, hex), block(0.34, 0.3, 0.1, 0, 0.38, -0.62, 0xeceae2),
    block(0.4, 0.42, 0.12, 0, 0.33, 0.34, 0x17191b), block(0.38, 0.1, 0.4, 0, 0.15, 0.12, 0x17191b), block(0.28, 0.3, 0.3, 0.4, 0.28, 0.42, 0x9aa1a4), painted(new THREE.TorusGeometry(0.15, 0.02, 6, 14).rotateX(-0.9).translate(0, 0.5, -0.22), 0x17191b)];
  for (const [wx, wz, r, w] of [[-0.52, -0.6, 0.13, 0.13], [0.52, -0.6, 0.13, 0.13], [-0.55, 0.45, 0.14, 0.2], [0.55, 0.45, 0.14, 0.2]]) b.push(painted(new THREE.CylinderGeometry(r, r, w, 12).rotateZ(Math.PI / 2).translate(wx, r, wz), 0x161718));
  return mergeGeometries(b)!.rotateY(turn).translate(x, 0, z);
}
function person(x: number, z: number, shirt: number) {
  return mergeGeometries([block(0.34, 0.82, 0.24, x, 0.41, z, 0x2b3240), block(0.44, 0.6, 0.28, x, 1.12, z, shirt), painted(new THREE.IcosahedronGeometry(0.13, 1).translate(x, 1.58, z), 0xc99a7a)])!;
}
export function buildPaddock(p: Paddock, carver: Carver) {
  const group = new THREE.Group(), s: GroundSample = { h: 0, corridor: 0, earth: 0, dist: 0 }, mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85, flatShading: true });
  const ground = (a: number, b: number) => { carver.sample(p.x + p.tx * a - p.ty * b, p.y + p.ty * a + p.tx * b, s); return s.h; };
  // Level with the highest ground under it, with a skirt down to the lowest.
  let hi = -1e9, lo = 1e9; for (let a = -W / 2; a <= W / 2; a += W / 12) for (let b = -D / 2; b <= D / 2; b += D / 6) { const h = ground(a, b); hi = Math.max(hi, h); lo = Math.min(lo, h); }
  group.position.set(p.x, hi + 0.12, -p.y); group.rotation.y = Math.atan2(p.ty, p.tx);
  const b: THREE.BufferGeometry[] = [block(W, hi - lo + 1, D, 0, -(hi - lo + 1) / 2, 0, 0x54585a)], deep = D / 2;
  for (let k = 0; k <= 8; k++) b.push(block(0.1, 0.02, 4.4, -11.5 + k * 3, 0.01, 0.4, 0xe4e4de)); // bays
  // Clubhouse
  b.push(block(15, 3.2, 7, -17, 1.6, -deep + 4.5, 0xe6e6e0), block(15.1, 1.2, 7.1, -17, 1.75, -deep + 4.5, 0x2d4450), block(16.4, 0.3, 8.6, -17, 3.35, -deep + 4.7, 0xc92a1c), block(1.2, 2.2, 0.1, -12.5, 1.1, -deep + 8.06, 0x17191b));
  // Awnings, each with its karts
  for (let k = 0; k < 5; k++) {
    const x = -5 + k * 6, z = -deep + 4, c = COLORS[k];
    for (const q of [-2.4, 2.4]) for (const r of [-2.4, 2.4]) b.push(block(0.07, 2.4, 0.07, x + q, 1.2, z + r, 0xd7d9d5));
    b.push(painted(new THREE.ConeGeometry(3.7, 1, 4).rotateY(Math.PI / 4).translate(x, 2.9, z), c), block(5.1, 0.3, 5.1, x, 2.35, z, c));
    b.push(parkedKart(c, x - 1.1, z, 0.1), parkedKart(COLORS[(k + 2) % 5], x + 1.1, z, -0.08), person(x + (k % 2 ? 2 : -2), z + 2.8, COLORS[(k + 1) % 5]));
  }
  for (let k = 0; k < 7; k++) b.push(parkedKart(COLORS[k % 5], -10 + k * 3, 0.5, Math.PI));
  // Vans
  for (let k = 0; k < 4; k++) { const x = -22 + k * 3.4, z = deep - 4.5, c = [0xe8e8e3, 0x3a4144, 0xe8e8e3, 0x1f4f8f][k]; b.push(block(2, 1.9, 4.6, x, 1.3, z, c), block(1.9, 0.9, 1.3, x, 0.85, z - 2.7, c), block(1.8, 0.7, 0.1, x, 1.75, z - 2.33, 0x1b2428)); for (const q of [-0.95, 0.95]) for (const r of [-2.2, 1.5]) b.push(painted(new THREE.CylinderGeometry(0.36, 0.36, 0.2, 12).rotateZ(Math.PI / 2).translate(x + q, 0.36, z + r), 0x161718)); }
  for (const [x, z, c] of [[-14, 1, 0xe9e5da], [-15, 1.6, 0x2d5f93], [3, 3.2, 0xd8402e], [11, 4, 0xe0a72c], [12, 3.6, 0x2b2f33]]) b.push(person(x, z, c));
  const mesh = new THREE.Mesh(mergeGeometries(b)!, mat); mesh.castShadow = mesh.receiveShadow = true; group.add(mesh); return group;
}
