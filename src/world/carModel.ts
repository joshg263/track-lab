import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

// Local axes: -z forward, y up, x right. Origin on the ground under the centre of mass.
// Everything is generated: lofted bodywork, aerofoil sections, turned wheels.
export interface CarModel {
  root: THREE.Group; wheel: THREE.Object3D; body: THREE.Group;
  radius: number; ratio: number; // wheel radius, and turns of the steering wheel per turn of the road wheels
  spin(angle: number, steer: number): void; display(gear: number, kmh: number, rpm: number): void;
  cockpit(inside: boolean): void; reach(): void; braking(on: boolean): void;
}
type V3 = [number, number, number];
const FRONT = -1.92, REAR = 1.62, RADIUS = 0.36;

const cr = (a: number, b: number, c: number, d: number, t: number) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
// Smooth curve through rows of numbers.
function flow(rows: number[][], sub: number) {
  const out: number[][] = [], n = rows.length;
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < sub; k++) out.push(rows[i].map((_, q) => cr(rows[Math.max(0, i - 1)][q], rows[i][q], rows[i + 1][q], rows[Math.min(n - 1, i + 2)][q], k / sub)));
  out.push(rows[n - 1]); return out;
}
function skin(rings: V3[][], closed: boolean, caps = true) {
  const pos: number[] = [], idx: number[] = [], m = rings[0].length;
  for (const r of rings) for (const p of r) pos.push(...p);
  const w = closed ? m : m - 1;
  for (let r = 0; r < rings.length - 1; r++) for (let k = 0; k < w; k++) { const a = r * m + k, b = r * m + ((k + 1) % m); idx.push(a, a + m, b, b, a + m, b + m); }
  if (caps) for (const [r, flip] of [[0, 0], [rings.length - 1, 1]]) {
    const c = pos.length / 3, q: V3 = [0, 0, 0]; for (const p of rings[r]) for (let d = 0; d < 3; d++) q[d] += p[d] / m;
    pos.push(...q); for (const p of rings[r]) pos.push(...p);
    for (let k = 0; k < w; k++) { const a = c + 1 + k, b = c + 1 + ((k + 1) % m); if (flip) idx.push(c, b, a); else idx.push(c, a, b); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
// Body section: z, centre x, half width, bottom, top, squareness (1 oval, 0.4 boxy), undercut (0-1 pulls the lower edge in)
function loft(rows: number[][], sub = 8, m = 36, caps = true) {
  return skin(flow(rows, sub).map(([z, cx, w, b, t, e, u]) => Array.from({ length: m }, (_, k): V3 => {
    const a = (k / m) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), y = Math.sign(s) * Math.abs(s) ** e;
    const x = Math.sign(c) * Math.abs(c) ** e * w, tuck = y < 0.2 ? 1 - u * ((0.2 - y) / 1.2) ** 1.4 : 1;
    // Undercut only pulls in the outer edge, so the body stays attached at the middle.
    return [cx + (cx === 0 || Math.sign(x) === Math.sign(cx) ? x * tuck : x), (b + t) / 2 + (y * (t - b)) / 2, z];
  })), true, caps);
}
// Wing element through span stations: x, y, leading edge z, chord, angle (radians, nose down positive), roll
function wing(rows: number[][], sub = 5, thick = 0.1) {
  const upper = [0, 0.02, 0.08, 0.2, 0.4, 0.65, 0.85, 1], ring: [number, number][] = [];
  const foil = (u: number) => 5 * thick * (0.2969 * Math.sqrt(u) - 0.126 * u - 0.3516 * u * u + 0.2843 * u ** 3 - 0.1015 * u ** 4);
  const camber = (u: number) => -0.32 * u * (1 - u);
  for (const u of upper) ring.push([u, camber(u) + foil(u)]);
  for (const u of upper.slice(1, -1).reverse()) ring.push([u, camber(u) - foil(u)]);
  return skin(flow(rows, sub).map(([x, y, z, c, a, roll]) => ring.map(([u, v]): V3 => {
    const back = (u * Math.cos(a) - v * Math.sin(a)) * c, up = (u * Math.sin(a) + v * Math.cos(a)) * c;
    return [x - up * Math.sin(roll), y + up * Math.cos(roll), z + back];
  })), true);
}
const flip = (g: THREE.BufferGeometry) => { const o = g.clone().scale(-1, 1, 1), i = o.index!; for (let k = 0; k < i.count; k += 3) { const a = i.getX(k); i.setX(k, i.getX(k + 1)); i.setX(k + 1, a); } o.computeVertexNormals(); return o; };
const plate = (pts: [number, number][], t: number, bevel = 0.004) => {
  const s = new THREE.Shape(); s.moveTo(...pts[0]); s.splineThru(pts.slice(1).map((p) => new THREE.Vector2(...p))); s.closePath();
  return new THREE.ExtrudeGeometry(s, { depth: t, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 20 });
};
const sharp = (pts: [number, number][], t: number) => new THREE.ExtrudeGeometry(new THREE.Shape(pts.map((p) => new THREE.Vector2(...p))), { depth: t, bevelEnabled: true, bevelSize: 0.004, bevelThickness: 0.004, bevelSegments: 2 });
// Side-on plate: points are (z, y); stands at x.
const fin = (g: THREE.BufferGeometry, x: number, t: number) => g.rotateY(-Math.PI / 2).translate(x + t / 2, 0, 0);
// Flat plate: points are (x, z).
const flat = (g: THREE.BufferGeometry, y: number) => g.rotateX(Math.PI / 2).translate(0, y, 0);
// Streamlined strut between two points.
function arm(a: V3, b: V3, chord = 0.05, thick = 0.016) {
  const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), g = new THREE.CylinderGeometry(0.5, 0.5, p.distanceTo(q), 12).scale(thick, 1, chord);
  return g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.clone().sub(p).normalize())).translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
}

export function buildCar(env: THREE.Texture | null = null): CarModel {
  const root = new THREE.Group(), body = new THREE.Group(), driver = new THREE.Group(); root.add(body); body.add(driver);
  const std = (color: number, roughness: number, metalness = 0, e = 0.5) => new THREE.MeshStandardMaterial({ color, roughness, metalness, envMap: env, envMapIntensity: e, side: THREE.DoubleSide });
  const carbon = std(0x15171a, 0.42, 0.25, 0.7), dull = std(0x0b0c0d, 0.85), rubber = std(0x161616, 0.88, 0, 0.25), metal = std(0x9aa0a3, 0.3, 0.85, 0.9), rim = std(0x24282b, 0.35, 0.6, 0.8), glove = std(0x7d1a14, 0.85, 0, 0.2), seat = std(0x1b1d1f, 0.95, 0, 0.1);
  const white = std(0xeceae2, 0.35), visor = std(0x101820, 0.08, 0.6, 1.2), mirror = std(0xb9c6cc, 0.05, 1, 1.3);
  // Paint: red over a black lower body, split by a white flash. Drawn per pixel so the edges stay crisp.
  const paint = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.55, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.12, envMap: env, envMapIntensity: 0.28, side: THREE.DoubleSide });
  paint.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvP=position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vP;').replace('#include <map_fragment>', /* glsl */ `
      vec3 red=vec3(.52,.008,.006), wht=vec3(.84,.83,.79), blk=vec3(.012,.013,.015);
      float ax=abs(vP.x);
      // Black sweeps up from the floor toward the rear wing.
      float sweep=.27+.05*smoothstep(-2.,-.4,vP.z)+.3*smoothstep(.5,2.3,vP.z)*smoothstep(.5,2.3,vP.z);
      float d=vP.y-sweep, w=fwidth(d)+.0005;
      vec3 c=mix(blk,wht,smoothstep(-w,w,d)); c=mix(c,red,smoothstep(-w,w,d-.028));
      // Twin stripes along the nose and over the engine cover.
      float up=smoothstep(.02,.05,d); float sw=fwidth(ax)+.0005;
      float st=(1.-smoothstep(.012-sw,.012+sw,abs(ax-.045)))*step(vP.z,-.75);
      c=mix(c,wht,st*up);
      diffuseColor.rgb=c;`);
  };
  const bins = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const put = (m: THREE.Material, ...gs: THREE.BufferGeometry[]) => { let b = bins.get(m); if (!b) bins.set(m, (b = [])); b.push(...gs); };
  const pair = (m: THREE.Material, ...gs: THREE.BufferGeometry[]) => { for (const g of gs) put(m, g, flip(g.index ? g : mergeVertices(g))); };
  const flush = (to: THREE.Object3D) => {
    for (const [m, gs] of bins) {
      const g = mergeGeometries(gs.map((q) => { const o = q.index ? q.toNonIndexed() : q; for (const k of Object.keys(o.attributes)) if (k !== 'position' && k !== 'normal') o.deleteAttribute(k); return o; }))!;
      const o = new THREE.Mesh(g, m); o.castShadow = o.receiveShadow = true; to.add(o);
    }
    bins.clear();
  };

  // ---- Chassis: drooping nose into the monocoque
  put(paint, loft([[-2.98, 0, 0.075, 0.155, 0.215, 0.8, 0], [-2.88, 0, 0.105, 0.15, 0.27, 0.75, 0], [-2.55, 0, 0.135, 0.17, 0.375, 0.68, 0], [-2.1, 0, 0.17, 0.2, 0.5, 0.6, 0.05], [-1.6, 0, 0.21, 0.2, 0.585, 0.55, 0.15], [-1.1, 0, 0.27, 0.17, 0.625, 0.52, 0.25], [-0.66, 0, 0.325, 0.13, 0.63, 0.5, 0.3]], 8, 44));
  // Cockpit tub: outer skin, padded rim, inner wall.
  const tub = flow([[-0.67, 0.325, 0.6, 0.27], [-0.35, 0.345, 0.595, 0.285], [0.05, 0.355, 0.625, 0.29], [0.4, 0.35, 0.7, 0.275], [0.62, 0.33, 0.76, 0.25]], 7);
  const wall = (f: (z: number, w: number, top: number, inner: number) => [number, number][]) => skin(tub.map(([z, w, top, inner]) => f(z, w, top, inner).map(([x, y]): V3 => [x, y, z])), false, false);
  pair(paint, wall((_z, w, top) => [[w * 0.7, 0.12], [w * 0.88, 0.2], [w, 0.38], [w + 0.005, top - 0.06], [w - 0.02, top - 0.012], [w - 0.04, top]]));
  pair(seat, wall((_z, w, top, inner) => [[w - 0.04, top], [inner + 0.015, top + 0.004], [inner, top - 0.03], [inner - 0.012, top - 0.16], [inner - 0.03, 0.2], [0, 0.17]]));
  put(seat, new THREE.CylinderGeometry(0.5, 0.5, 0.01, 32).rotateX(Math.PI / 2).scale(0.6, 0.46, 1).translate(0, 0.375, -0.652));
  pair(seat, new THREE.BoxGeometry(0.05, 0.02, 1.0).translate(0.3, 0.612, -0.12).rotateX(0.02));
  // ---- Engine cover, airbox and fin
  put(paint, loft([[0.56, 0, 0.115, 0.76, 1.0, 0.8, 0], [0.75, 0, 0.15, 0.5, 0.985, 0.8, 0], [1.05, 0, 0.185, 0.3, 0.92, 0.85, 0], [1.45, 0, 0.165, 0.24, 0.79, 0.9, 0], [1.9, 0, 0.11, 0.24, 0.62, 0.95, 0], [2.3, 0, 0.055, 0.28, 0.47, 1, 0]], 8, 36));
  put(dull, new THREE.CylinderGeometry(0.5, 0.5, 0.012, 28).rotateX(Math.PI / 2).scale(0.185, 0.19, 1).translate(0, 0.88, 0.552));
  put(paint, new THREE.TorusGeometry(0.5, 0.055, 8, 32).scale(0.2, 0.21, 0.35).translate(0, 0.88, 0.556));
  put(paint, loft([[0.5, 0, 0.27, 0.3, 0.74, 0.6, 0], [0.75, 0, 0.29, 0.2, 0.74, 0.65, 0], [1.1, 0, 0.24, 0.18, 0.66, 0.7, 0], [1.6, 0, 0.15, 0.2, 0.5, 0.8, 0]], 6, 32, false));
  put(paint, fin(plate([[0.95, 0.9], [1.4, 0.93], [1.95, 0.88], [2.12, 0.82], [2.08, 0.6], [1.6, 0.66], [1.1, 0.82]], 0.012), 0, 0.012));
  put(carbon, new THREE.BoxGeometry(0.05, 0.035, 0.1).translate(0, 1.03, 0.62));
  put(metal, new THREE.CylinderGeometry(0.062, 0.062, 0.2, 20, 1, true).rotateX(Math.PI / 2 - 0.1).translate(0, 0.47, 2.32));
  put(dull, new THREE.CylinderGeometry(0.056, 0.056, 0.01, 20).rotateX(Math.PI / 2 - 0.1).translate(0, 0.47, 2.26));
  // ---- Sidepods: high mouth, deep undercut, ramp falling to the floor at the back
  pair(paint, loft([[-0.5, 0.5, 0.2, 0.33, 0.535, 0.42, 0.25], [-0.42, 0.505, 0.215, 0.3, 0.555, 0.42, 0.4], [-0.1, 0.51, 0.23, 0.2, 0.56, 0.45, 0.6], [0.4, 0.485, 0.245, 0.1, 0.55, 0.5, 0.55], [0.9, 0.41, 0.24, 0.08, 0.47, 0.58, 0.35], [1.35, 0.3, 0.2, 0.08, 0.36, 0.7, 0.15], [1.75, 0.2, 0.13, 0.08, 0.24, 0.85, 0], [2.0, 0.14, 0.07, 0.08, 0.16, 1, 0]], 8, 40));
  pair(dull, loft([[-0.512, 0.505, 0.172, 0.355, 0.51, 0.42, 0.2], [-0.505, 0.505, 0.176, 0.35, 0.515, 0.42, 0.2]], 1, 36));
  for (let k = 0; k < 5; k++) pair(dull, new THREE.BoxGeometry(0.17, 0.006, 0.02).rotateZ(0.18).rotateX(0.1).translate(0.5 - k * 0.012, 0.558 - k * 0.013, 0.1 + k * 0.09)); // cooling louvres
  // ---- Floor, edge wing, fences and diffuser
  pair(carbon, flat(sharp([[0, -1.0], [0.26, -1.0], [0.42, -0.92], [0.72, -0.72], [0.8, -0.5], [0.8, 0.75], [0.76, 1.05], [0.56, 1.24], [0.5, 1.5], [0.5, 1.7], [0, 1.7]], 0.022), 0.07));
  pair(carbon, flat(sharp([[0.77, -0.35], [0.83, -0.3], [0.83, 0.6], [0.77, 0.7]], 0.008), 0.105));
  for (const [x, z] of [[0.36, -1.02], [0.48, -0.96], [0.6, -0.86], [0.71, -0.74]]) pair(carbon, fin(plate([[z, 0.06], [z + 0.03, 0.2], [z + 0.2, 0.25], [z + 0.42, 0.18], [z + 0.45, 0.06]], 0.006), x, 0.006));
  put(carbon, skin(flow([[1.62, 0.06], [1.85, 0.1], [2.05, 0.18], [2.2, 0.29]], 5).map(([z, y]): V3[] => [[-0.5, y, z], [0.5, y, z], [0.5, y + 0.015, z], [-0.5, y + 0.015, z]]), true));
  for (const x of [-0.5, -0.3, -0.12, 0.12, 0.3, 0.5]) put(carbon, fin(sharp([[1.6, 0.045], [2.2, 0.045], [2.22, 0.3], [2.05, 0.19], [1.8, 0.1]], 0.008), x, 0.008));
  put(dull, new THREE.BoxGeometry(0.28, 0.02, 3).translate(0, 0.036, 0.35));
  // ---- Front wing: four elements sweeping out to rolled endplates
  const fw = [ // z, y, chord at the root and tip, angle
    { z: -3.02, y: 0.095, c: 0.27, tip: 0.2, a: 0.08 }, { z: -2.795, y: 0.128, c: 0.15, tip: 0.12, a: 0.28 }, { z: -2.68, y: 0.172, c: 0.13, tip: 0.1, a: 0.44 }, { z: -2.58, y: 0.225, c: 0.115, tip: 0.085, a: 0.58 }];
  fw.forEach((e, q) => {
    const row = (x: number, lift: number, u: number) => [x, e.y + lift, e.z + 0.17 * u * u, e.c + (e.tip - e.c) * u, e.a * (1 - 0.35 * u), 0];
    pair(q === 0 ? carbon : q === 3 ? white : paint, wing([row(0.02, 0.045, 0), row(0.18, 0.04, 0.12), row(0.36, -0.005, 0.32), row(0.62, -0.012, 0.6), row(0.86, 0.0, 0.88), row(0.955, 0.02, 1)], 4, 0.09));
  });
  pair(carbon, skin(flow([[-2.93, 0.95, 0.06, 0.2], [-2.75, 0.975, 0.05, 0.27], [-2.55, 0.985, 0.05, 0.315], [-2.4, 0.965, 0.06, 0.32]], 5).map(([z, x, b, t]): V3[] => [[x, b, z], [x + 0.012, (b + t) / 2, z], [x - 0.012, t, z], [x - 0.024, t, z], [x - 0.004, (b + t) / 2, z], [x - 0.014, b, z]]), true));
  pair(carbon, flat(sharp([[0.94, -2.9], [1.0, -2.8], [1.0, -2.42], [0.95, -2.4]], 0.01), 0.062));
  // ---- Rear wing: main plane and flap rolling into the endplates, beam wing, pylon
  const tip = (y: number, z: number, c: number, a: number) => [[0, y, z, c, a, 0], [0.25, y, z, c, a, 0], [0.4, y + 0.004, z, c, a, 0.05], [0.47, y + 0.03, z, c, a * 0.9, 0.5], [0.497, y + 0.085, z, c * 0.94, a * 0.7, 1.2]];
  pair(carbon, wing(tip(0.82, 2.02, 0.27, 0.2), 5, 0.1)); pair(paint, wing(tip(0.925, 2.27, 0.16, 0.62), 5, 0.09));
  pair(carbon, wing([[0, 0.42, 2.08, 0.16, 0.35, 0], [0.3, 0.43, 2.08, 0.16, 0.35, 0], [0.49, 0.47, 2.1, 0.14, 0.3, 0]], 4)); pair(carbon, wing([[0, 0.49, 2.2, 0.12, 0.6, 0], [0.3, 0.5, 2.2, 0.12, 0.6, 0], [0.49, 0.54, 2.2, 0.1, 0.5, 0]], 4));
  pair(paint, fin(sharp([[1.98, 0.74], [1.985, 0.95], [2.02, 1.0], [2.42, 1.015], [2.46, 0.98], [2.46, 0.78], [2.4, 0.66], [2.36, 0.5], [2.35, 0.32], [2.12, 0.3], [2.12, 0.52], [2.06, 0.66]], 0.012), 0.5, 0.012));
  pair(carbon, fin(plate([[1.98, 0.42], [2.02, 0.75], [2.06, 0.9], [2.14, 0.9], [2.13, 0.7], [2.12, 0.42]], 0.012), 0.07, 0.012));
  put(carbon, new THREE.BoxGeometry(0.1, 0.12, 0.3).translate(0, 0.33, 2.3));
  // ---- Halo, mirrors
  const curve = (p: V3[]) => new THREE.CatmullRomCurve3(p.map((q) => new THREE.Vector3(...q)));
  const hoop = new THREE.TubeGeometry(curve([[-0.3, 0.73, 0.62], [-0.345, 0.9, 0.36], [-0.33, 0.985, 0], [-0.22, 1.03, -0.42], [0, 1.045, -0.62], [0.22, 1.03, -0.42], [0.33, 0.985, 0], [0.345, 0.9, 0.36], [0.3, 0.73, 0.62]]), 80, 0.024, 12);
  put(carbon, hoop); put(carbon, skin(flow([[0.63, -0.98, 0.014, 0.06], [0.8, -0.8, 0.012, 0.045], [1.035, -0.62, 0.016, 0.035]], 6).map(([y, z, w, c]): V3[] => Array.from({ length: 12 }, (_, k): V3 => [Math.cos((k / 12) * 6.2832) * w, y, z + Math.sin((k / 12) * 6.2832) * c])), true));
  pair(paint, loft([[-0.86, 0.6, 0.075, 0.655, 0.72, 0.7, 0], [-0.82, 0.6, 0.1, 0.64, 0.735, 0.6, 0], [-0.765, 0.6, 0.102, 0.64, 0.735, 0.55, 0]], 4, 24));
  pair(mirror, new THREE.BoxGeometry(0.17, 0.066, 0.004).translate(0.6, 0.688, -0.762));
  pair(carbon, arm([0.33, 0.6, -0.72], [0.56, 0.655, -0.8], 0.04, 0.012), arm([0.55, 0.62, -0.46], [0.61, 0.65, -0.8], 0.03, 0.01));
  // ---- Suspension: streamlined wishbones, push rod in front, pull rod behind
  const zf = FRONT, zr = REAR;
  pair(carbon, arm([0.18, 0.52, zf - 0.22], [0.7, 0.47, zf - 0.02], 0.065), arm([0.21, 0.5, zf + 0.3], [0.7, 0.47, zf + 0.02], 0.065), arm([0.17, 0.27, zf - 0.24], [0.7, 0.24, zf - 0.02], 0.065), arm([0.21, 0.27, zf + 0.34], [0.7, 0.24, zf + 0.02], 0.065), arm([0.19, 0.53, zf + 0.04], [0.7, 0.27, zf], 0.045, 0.02), arm([0.19, 0.4, zf - 0.14], [0.7, 0.36, zf - 0.13], 0.04));
  pair(carbon, arm([0.13, 0.5, zr - 0.38], [0.62, 0.48, zr], 0.06), arm([0.1, 0.46, zr + 0.24], [0.62, 0.48, zr + 0.02], 0.06), arm([0.15, 0.24, zr - 0.4], [0.62, 0.25, zr], 0.06), arm([0.1, 0.24, zr + 0.26], [0.62, 0.25, zr + 0.02], 0.06), arm([0.16, 0.22, zr - 0.2], [0.62, 0.46, zr - 0.04], 0.04, 0.02), arm([0.1, 0.36, zr + 0.02], [0.62, 0.36, zr + 0.02], 0.05, 0.05));
  flush(body);
  const lamp = new THREE.MeshBasicMaterial({ color: 0x3a0705 });
  const rain = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.02), lamp); rain.position.set(0, 0.34, 2.46); body.add(rain);

  // ---- Race number
  const num = document.createElement('canvas'); num.width = num.height = 128; const ng = num.getContext('2d')!;
  ng.font = 'italic 700 120px "Barlow Condensed", sans-serif'; ng.textAlign = 'center'; ng.textBaseline = 'middle'; ng.lineWidth = 10; ng.strokeStyle = '#111'; ng.strokeText('63', 62, 68); ng.fillStyle = '#fff'; ng.fillText('63', 62, 68);
  const nt = new THREE.CanvasTexture(num); nt.colorSpace = THREE.SRGBColorSpace; nt.anisotropy = 8;
  const decal = new THREE.MeshStandardMaterial({ map: nt, transparent: true, polygonOffset: true, polygonOffsetFactor: -4, roughness: 0.4 });
  for (const s of [-1, 1]) { const o = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.25), decal); o.position.set(s * 0.009, 0.8, 1.72); o.rotation.y = (s * Math.PI) / 2; body.add(o); }

  // ---- Driver, hidden from the cockpit view
  put(white, new THREE.SphereGeometry(0.135, 32, 24).scale(0.92, 1, 1.1).translate(0, 0.79, 0.24));
  put(visor, new THREE.SphereGeometry(0.139, 32, 12, Math.PI * 1.17, Math.PI * 0.66, 1.2, 0.55).scale(0.92, 1, 1.1).translate(0, 0.79, 0.24));
  put(seat, new THREE.CapsuleGeometry(0.1, 0.3, 6, 14).rotateZ(Math.PI / 2).translate(0, 0.58, 0.27), new THREE.TorusGeometry(0.24, 0.05, 10, 24, Math.PI).rotateX(-Math.PI / 2).rotateY(Math.PI).translate(0, 0.72, 0.36));
  flush(driver);

  // ---- Wheels
  const hubs: { steer: THREE.Group; roll: THREE.Group; front: boolean }[] = [];
  const band = new THREE.MeshBasicMaterial({ color: 0xd9b21d, side: THREE.DoubleSide }), letters = new THREE.MeshBasicMaterial({ color: 0xc4c1b6, side: THREE.DoubleSide });
  const sleeve = std(0x2a2f36, 0.95, 0, 0.25), cuff = std(0xd9d5c8, 0.9, 0, 0.2), nuts = [std(0xc92a1c, 0.35, 0.6), std(0x2f6fd0, 0.35, 0.6)];
  for (const front of [true, false]) for (const s of [-1, 1]) {
    const steer = new THREE.Group(), roll = new THREE.Group(), w = front ? 0.305 : 0.405, h = w / 2, r = RADIUS, rr = 0.235;
    steer.position.set(s * (front ? 0.845 : 0.795), r, front ? FRONT : REAR); steer.add(roll); root.add(steer);
    const turned = (pts: number[][], n = 56) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), n).rotateZ(-Math.PI / 2 * s); // +profile faces out
    put(rubber, turned([[rr, -h + 0.02], [rr + 0.02, -h + 0.004], [r - 0.045, -h - 0.004], [r - 0.018, -h + 0.008], [r - 0.004, -h + 0.03], [r, -h + 0.06], [r, h - 0.06], [r - 0.004, h - 0.03], [r - 0.018, h - 0.008], [r - 0.045, h + 0.004], [rr + 0.02, h - 0.004], [rr, h - 0.02]]));
    put(rim, turned([[rr, -h + 0.02], [rr - 0.012, -h + 0.03], [rr - 0.012, h - 0.03], [rr, h - 0.02]]));
    // Aero disc covers with a shallow dish, a lip and shallow blades
    put(rim, turned([[0.0, h - 0.035], [0.05, h - 0.035], [0.075, h - 0.06], [0.16, h - 0.05], [rr - 0.012, h - 0.028]]), turned([[0, -h + 0.06], [rr - 0.012, -h + 0.03]]));
    put(metal, turned([[rr - 0.016, h - 0.026], [rr - 0.006, h - 0.016], [rr + 0.002, h - 0.018]]));
    for (let k = 0; k < 10; k++) put(carbon, new THREE.BoxGeometry(0.006, 0.13, 0.018).translate(s * (h - 0.049), 0.15, 0).rotateX((k / 10) * Math.PI * 2));
    put(nuts[s > 0 ? 0 : 1], new THREE.CylinderGeometry(0.026, 0.032, 0.05, 6).rotateZ(Math.PI / 2).translate(s * (h - 0.02), 0, 0));
    for (let k = 0; k < 2; k++) {
      put(band, new THREE.RingGeometry(rr + 0.046, rr + 0.062, 30, 1, k * Math.PI + 0.35, 2.4).rotateY((s * Math.PI) / 2).translate(s * (h + 0.0045), 0, 0));
      for (let q = 0; q < 5; q++) put(letters, new THREE.RingGeometry(rr + 0.05, rr + 0.075, 3, 1, k * Math.PI - 0.16 + q * 0.085, 0.05).rotateY((s * Math.PI) / 2).translate(s * (h + 0.005), 0, 0));
    }
    flush(roll);
    // Brake drum and inner fairing do not turn; front wheels carry the small deflector over the tyre.
    put(carbon, new THREE.CylinderGeometry(0.2, 0.2, 0.08, 28).rotateZ(Math.PI / 2).translate(-s * (h - 0.01), 0, 0), new THREE.BoxGeometry(0.05, 0.22, 0.12).translate(-s * (h + 0.03), 0.02, front ? -0.17 : -0.18));
    if (front) {
      const arc = Array.from({ length: 14 }, (_, k): V3[] => { const a = -0.25 + (k / 13) * 1.15, R = r + 0.035 + 0.02 * (k / 13); return [[-s * 0.13, 0], [-s * 0.02, 0], [-s * 0.02, 0.007], [-s * 0.13, 0.007]].map(([x, d]): V3 => [x, Math.cos(a) * (R + d), Math.sin(a) * (R + d)]); });
      put(carbon, skin(arc, true), arm([-s * (h + 0.02), 0.14, 0.05], [-s * 0.13, r + 0.04, 0.03], 0.06, 0.01));
    }
    flush(steer);
    hubs.push({ steer, roll, front });
  }

  // ---- Steering wheel with a live display
  const wheelMount = new THREE.Group(); wheelMount.position.set(0, 0.6, -0.42); wheelMount.rotation.x = -0.3; wheelMount.scale.setScalar(1.12); body.add(wheelMount);
  const wheel = new THREE.Group(); wheelMount.add(wheel);
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; wheel.add(o); return o; };
  add(plate([[-0.12, 0.03], [-0.1, 0.07], [0, 0.066], [0.1, 0.07], [0.12, 0.03], [0.11, -0.05], [0.06, -0.075], [0, -0.066], [-0.06, -0.075], [-0.11, -0.05]], 0.016), carbon, 0, 0, -0.008);
  for (const s of [-1, 1]) {
    const grip = add(new THREE.TubeGeometry(curve([[s * 0.1, 0.07, 0], [s * 0.135, 0.055, 0.004], [s * 0.142, 0, 0.008], [s * 0.132, -0.06, 0.004], [s * 0.1, -0.072, 0]]), 24, 0.017, 10), rubber); grip.castShadow = false;
    // Gloved hand wrapped round the grip: palm, thumb and four fingers
    const palm = add(new THREE.SphereGeometry(0.034, 16, 12).scale(0.75, 1.15, 0.8), glove, s * 0.158, -0.005, 0.01); palm.rotation.z = s * 0.12;
    for (let k = 0; k < 4; k++) add(new THREE.CapsuleGeometry(0.0105, 0.03, 4, 8).rotateZ(Math.PI / 2), glove, s * 0.146, 0.032 - k * 0.021, -0.02 + (k === 0 ? 0.004 : 0));
    add(new THREE.CapsuleGeometry(0.0115, 0.032, 4, 8).rotateZ(s * 0.95), glove, s * 0.132, 0.022, 0.03);
    for (let k = 0; k < 3; k++) add(new THREE.CylinderGeometry(0.0065, 0.0065, 0.01, 12).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: [0x3aa65a, 0xe0a72c, 0x3a78c2][k] }), s * 0.087, 0.035 - k * 0.034, 0.013);
    add(new THREE.CylinderGeometry(0.012, 0.013, 0.012, 16).rotateX(Math.PI / 2), metal, s * 0.04, -0.052, 0.013);
  }
  // Arms: the shoulders stay in the seat, the hands go round with the wheel, and the elbows bend to suit.
  const RINGS = 26, SIDES = 14, UPPER = 0.29, FORE = 0.27;
  const arms = [-1, 1].map((s) => {
    const tube = (rings: number, m: THREE.Material) => {
      const g = new THREE.BufferGeometry(), idx: number[] = []; g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(rings * SIDES * 3), 3));
      for (let r = 0; r < rings - 1; r++) for (let k = 0; k < SIDES; k++) { const a = r * SIDES + k, b = r * SIDES + ((k + 1) % SIDES); idx.push(a, a + SIDES, b, b, a + SIDES, b + SIDES); }
      g.setIndex(idx); const o = new THREE.Mesh(g, m); o.frustumCulled = false; o.receiveShadow = true; body.add(o); return o;
    };
    return { s, arm: tube(RINGS, sleeve), cuff: tube(4, cuff), shoulder: new THREE.Vector3(s * 0.2, 0.52, 0.17) };
  });
  const hand = new THREE.Vector3(), elbow = new THREE.Vector3(), along = new THREE.Vector3(), pole = new THREE.Vector3(), at = new THREE.Vector3(), dirn = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3(), low = new THREE.Vector3();
  function reach() {
    wheelMount.updateMatrix(); wheel.updateMatrix();
    for (const q of arms) {
      hand.set(q.s * 0.166, -0.022, 0.03).applyMatrix4(wheel.matrix).applyMatrix4(wheelMount.matrix); hand.z += 0.025;
      along.copy(hand).sub(q.shoulder); const span = along.length(), d = Math.min(span, (UPPER + FORE) * 0.985); along.normalize();
      const a = (UPPER * UPPER - FORE * FORE + d * d) / (2 * d), out = Math.sqrt(Math.max(0, UPPER * UPPER - a * a));
      pole.set(q.s * 0.35, -1, 0.1); pole.addScaledVector(along, -pole.dot(along)).normalize();
      elbow.copy(q.shoulder).addScaledVector(along, (a / d) * span).addScaledVector(pole, out);
      // Follow the bones with the corner at the elbow rounded off.
      const point = (t: number, o: THREE.Vector3) => { const e = 0.5, r = 0.13; if (t < e - r) return o.copy(q.shoulder).lerp(elbow, t / e); if (t > e + r) return o.copy(elbow).lerp(hand, (t - e) / (1 - e)); const v = (t - e + r) / (2 * r); at.copy(q.shoulder).lerp(elbow, (e - r) / e); low.copy(elbow).lerp(hand, r / (1 - e)); return o.set(0, 0, 0).addScaledVector(at, (1 - v) ** 2).addScaledVector(elbow, 2 * v * (1 - v)).addScaledVector(low, v * v); };
      const wrap = (mesh: THREE.Mesh, rings: number, t0: number, t1: number, size: (t: number) => number) => {
        const p = mesh.geometry.getAttribute('position') as THREE.BufferAttribute, c = new THREE.Vector3(), n = new THREE.Vector3();
        for (let r = 0; r < rings; r++) {
          const t = t0 + ((t1 - t0) * r) / (rings - 1); point(t, c); point(Math.min(1, t + 0.02), n); point(Math.max(0, t - 0.02), dirn); dirn.subVectors(n, dirn).normalize();
          u.set(1, 0, 0).addScaledVector(dirn, -dirn.x).normalize(); w.crossVectors(dirn, u); const R = size(t);
          for (let k = 0; k < SIDES; k++) { const f = (k / SIDES) * Math.PI * 2, x = Math.cos(f) * R, y = Math.sin(f) * R; p.setXYZ(r * SIDES + k, c.x + u.x * x + w.x * y, c.y + u.y * x + w.y * y, c.z + u.z * x + w.z * y); }
        }
        p.needsUpdate = true; mesh.geometry.computeVertexNormals();
      };
      // Narrow at the wrist, fuller below the elbow, with soft creases in the cloth around the bend.
      wrap(q.arm, RINGS, 0, 0.97, (t) => 0.045 - 0.019 * Math.max(0, (t - 0.5) / 0.5) ** 1.3 + 0.0022 * Math.sin(t * 95) * Math.exp(-(((t - 0.52) / 0.16) ** 2)));
      wrap(q.cuff, 4, 0.925, 1, () => 0.0285);
    }
  }
  reach();
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  add(new THREE.PlaneGeometry(0.125, 0.078), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), 0, 0.012, 0.0135).castShadow = false;
  const g = cv.getContext('2d')!;
  let last = '';
  return {
    root, body, wheel, reach, radius: 0.36, ratio: 7,
    cockpit(inside) { driver.visible = !inside; },
    braking(on) { lamp.color.setHex(on ? 0xff2a14 : 0x3a0705); },
    spin(angle, steer) { for (const h of hubs) { h.roll.rotation.x = -angle; if (h.front) h.steer.rotation.y = steer; } },
    display(gear, kmh, rpm) {
      const lit = Math.max(0, Math.min(10, Math.round((rpm - 8200) / 360))), key = `${gear}|${Math.round(kmh / 2)}|${lit}`;
      if (key === last) return; last = key;
      g.fillStyle = '#07090a'; g.fillRect(0, 0, 256, 160);
      for (let i = 0; i < 10; i++) { g.fillStyle = i < lit ? (i < 4 ? '#36d36b' : i < 8 ? '#ff4530' : '#5a8bff') : '#23282a'; g.fillRect(10 + i * 24, 8, 19, 13); }
      g.fillStyle = '#f5f3ea'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.font = '700 118px "Barlow Condensed", sans-serif'; g.fillText(String(gear), 72, 96);
      g.font = '600 62px "Barlow Condensed", sans-serif'; g.fillText(String(Math.round(kmh)), 184, 88); g.font = '500 24px "Barlow Condensed", sans-serif'; g.fillStyle = '#9aa39f'; g.fillText('km/h', 184, 130);
      tex.needsUpdate = true;
    },
  };
}
