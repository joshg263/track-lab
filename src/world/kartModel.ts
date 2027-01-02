import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { KART } from '../core/vehicle.ts';
import type { CarModel } from './carModel.ts';

// A rental kart and its driver. Local axes as for the car: -z forward, y up, x right, origin on the ground
// under the centre of mass. The driver sits upright in the open, so legs, arms and wheel are all in view.
type V3 = [number, number, number];
const FRONT = -KART.a, REAR = KART.b, RF = 0.13, RR = 0.14;

export function buildKart(env: THREE.Texture | null = null): CarModel {
  const root = new THREE.Group(), body = new THREE.Group(), head = new THREE.Group(); root.add(body); body.add(head);
  const std = (color: number, roughness: number, metalness = 0, e = 0.5) => new THREE.MeshStandardMaterial({ color, roughness, metalness, envMap: env, envMapIntensity: e, side: THREE.DoubleSide });
  const red = std(0xb3160e, 0.38, 0, 0.4), white = std(0xeceae2, 0.4), black = std(0x17191b, 0.6), rubber = std(0x161616, 0.9, 0, 0.2), steel = std(0xa7adb0, 0.3, 0.85, 0.9), frame = std(0x2b3033, 0.4, 0.5, 0.7);
  const suit = std(0x2a3550, 0.95, 0, 0.2), glove = std(0x7d1a14, 0.85, 0, 0.2), boot = std(0x1b1d1f, 0.9), visor = std(0x101820, 0.08, 0.6, 1.2);
  const bins = new Map<THREE.Material, THREE.BufferGeometry[]>();
  const put = (m: THREE.Material, ...gs: THREE.BufferGeometry[]) => { let b = bins.get(m); if (!b) bins.set(m, (b = [])); b.push(...gs); };
  const flush = (to: THREE.Object3D) => {
    for (const [m, gs] of bins) {
      const o = new THREE.Mesh(mergeGeometries(gs.map((q) => { const g = q.index ? q.toNonIndexed() : q; g.deleteAttribute('uv'); return g; }))!, m);
      o.castShadow = o.receiveShadow = true; to.add(o);
    }
    bins.clear();
  };
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const tube = (r: number, pts: V3[], n = 40, closed = false) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)), closed), n, r, 10, closed);
  const limb = (r0: number, r1: number, a: V3, b: V3) => {
    const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), d = q.clone().sub(p);
    return new THREE.CylinderGeometry(r1, r0, d.length(), 14).applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize())).translate((p.x + q.x) / 2, (p.y + q.y) / 2, (p.z + q.z) / 2);
  };
  const ball = (r: number, x: number, y: number, z: number) => new THREE.SphereGeometry(r, 18, 14).translate(x, y, z);
  // Rounded plastic bodywork: an outline in plan, pulled up to a height.
  const shell = (pts: [number, number][], y: number, h: number, bevel: number) => {
    const s = new THREE.Shape(); s.moveTo(...pts[0]); for (const p of pts.slice(1)) s.lineTo(...p); s.closePath();
    return new THREE.ExtrudeGeometry(s, { depth: h - bevel * 2, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 4 }).rotateX(Math.PI / 2).translate(0, y + h - bevel, 0);
  };

  // ---- Chassis: rails, floor tray, axles
  for (const s of [-1, 1]) put(frame, tube(0.016, [[s * 0.2, 0.07, FRONT - 0.2], [s * 0.24, 0.07, FRONT + 0.12], [s * 0.31, 0.07, -0.1], [s * 0.33, 0.07, 0.25], [s * 0.33, 0.1, REAR + 0.12]]));
  put(frame, limb(0.014, 0.014, [-0.48, RF, FRONT], [0.48, RF, FRONT]), limb(0.012, 0.012, [0, 0.1, FRONT + 0.14], [0, 0.5, -0.33]));
  put(steel, box(0.56, 0.008, 0.78, 0, 0.055, FRONT + 0.3), limb(0.02, 0.02, [-0.5, RR, REAR], [0.5, RR, REAR]), new THREE.CylinderGeometry(0.09, 0.09, 0.01, 24).rotateZ(Math.PI / 2).translate(-0.18, RR, REAR));
  // Pedals: brake on the left, throttle on the right
  put(steel, box(0.07, 0.11, 0.012, -0.15, 0.15, FRONT - 0.11)); put(red, box(0.07, 0.11, 0.012, 0.15, 0.15, FRONT - 0.11));
  // ---- Bodywork: nose, front panel, side pods, rear bumper
  put(red, shell([[-0.5, FRONT - 0.2], [-0.42, FRONT - 0.33], [-0.16, FRONT - 0.42], [0.16, FRONT - 0.42], [0.42, FRONT - 0.33], [0.5, FRONT - 0.2], [0.3, FRONT - 0.2], [0.24, FRONT - 0.17], [-0.24, FRONT - 0.17], [-0.3, FRONT - 0.2]], 0.06, 0.15, 0.03));
  put(white, box(0.3, 0.29, 0.022, 0, 0, 0).rotateX(0.52).translate(0, 0.36, FRONT + 0.05));
  for (const s of [-1, 1]) {
    const pod: [number, number][] = [[s * 0.4, -0.36], [s * 0.58, -0.28], [s * 0.64, 0.16], [s * 0.6, 0.25], [s * 0.4, 0.25]];
    put(red, shell(pod, 0.06, 0.17, 0.03)); put(white, box(0.01, 0.05, 0.36, s * 0.655, 0.155, -0.05));
  }
  put(black, tube(0.035, [[-0.66, 0.16, REAR + 0.1], [-0.6, 0.16, REAR + 0.24], [-0.3, 0.16, REAR + 0.28], [0.3, 0.16, REAR + 0.28], [0.6, 0.16, REAR + 0.24], [0.66, 0.16, REAR + 0.1]]));
  // ---- Engine beside the seat: crankcase, finned head, tank, exhaust
  put(black, box(0.2, 0.17, 0.24, 0.41, 0.2, 0.26)); for (let k = 0; k < 5; k++) put(steel, box(0.17, 0.008, 0.18, 0.41, 0.3 + k * 0.018, 0.26));
  put(white, box(0.19, 0.08, 0.17, 0.41, 0.43, 0.25)); put(steel, tube(0.02, [[0.44, 0.26, 0.37], [0.46, 0.26, 0.48], [0.38, 0.26, 0.6]], 16), limb(0.045, 0.045, [0.42, 0.26, 0.6], [0.16, 0.26, 0.6]));
  // ---- Seat: a shell around hips and back
  const shellSeat = new THREE.CylinderGeometry(0.235, 0.19, 0.46, 28, 1, true, -Math.PI * 0.52, Math.PI * 1.04).rotateX(0.3).translate(0, 0.37, 0.2);
  put(black, shellSeat, new THREE.SphereGeometry(0.2, 24, 10, 0, Math.PI * 2, Math.PI * 0.55, Math.PI * 0.45).scale(1, 0.55, 1.15).translate(0, 0.2, 0.13));
  // ---- Driver below the neck: hips, bent legs either side of the column, boots on the pedals
  for (const s of [-1, 1]) {
    const hip: V3 = [s * 0.09, 0.2, 0.06], knee: V3 = [s * 0.2, 0.39, -0.3], ankle: V3 = [s * 0.15, 0.13, FRONT + 0.03];
    put(suit, limb(0.082, 0.062, hip, knee), ball(0.063, ...knee), limb(0.06, 0.043, knee, ankle), ball(0.083, ...hip));
    put(boot, box(0.075, 0.07, 0.2, 0, 0, 0).rotateX(-0.45).translate(s * 0.15, 0.13, FRONT - 0.03));
  }
  flush(body);
  // Torso and helmet, hidden from the driver's own view
  put(suit, new THREE.CapsuleGeometry(0.15, 0.24, 8, 20).scale(1.12, 1, 0.78).rotateX(0.26).translate(0, 0.44, 0.17), limb(0.055, 0.055, [0, 0.6, 0.2], [0, 0.72, 0.21]));
  put(white, new THREE.SphereGeometry(0.135, 32, 24).scale(0.94, 1.02, 1.08).translate(0, 0.81, 0.2)); put(red, new THREE.TorusGeometry(0.128, 0.012, 8, 40).rotateY(Math.PI / 2).scale(1, 1.03, 1.09).translate(0, 0.81, 0.2));
  put(visor, new THREE.SphereGeometry(0.139, 32, 12, Math.PI * 1.17, Math.PI * 0.66, 1.15, 0.6).scale(0.94, 1.02, 1.08).translate(0, 0.81, 0.2));
  flush(head);
  const lamp = new THREE.MeshBasicMaterial({ color: 0x3a0705 }), lit = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.03, 0.01), lamp); lit.position.set(0, 0.17, REAR + 0.317); body.add(lit);

  // ---- Race number on the front panel and both pods
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!;
  g.font = 'italic 700 112px "Barlow Condensed", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#15181a'; g.fillText('63', 60, 70);
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 8;
  const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.24), new THREE.MeshStandardMaterial({ map: tex, transparent: true, roughness: 0.5 }));
  plate.rotation.set(0.52, Math.PI, 0, 'XYZ'); plate.position.set(0, 0.366, FRONT + 0.037); body.add(plate);

  // ---- Wheels: fat slicks on small rims
  const hubs: { steer: THREE.Group; roll: THREE.Group; front: boolean }[] = [];
  for (const front of [true, false]) for (const s of [-1, 1]) {
    const steer = new THREE.Group(), roll = new THREE.Group(), r = front ? RF : RR, h = (front ? 0.125 : 0.2) / 2, rim = 0.068;
    steer.position.set(s * (front ? 0.54 : 0.57), r, front ? FRONT : REAR); steer.add(roll); root.add(steer);
    const turned = (pts: number[][]) => new THREE.LatheGeometry(pts.map(([a, b]) => new THREE.Vector2(a, b)), 36).rotateZ((-Math.PI / 2) * s);
    put(rubber, turned([[rim, -h + 0.01], [r - 0.03, -h], [r - 0.008, -h + 0.012], [r, -h + 0.03], [r, h - 0.03], [r - 0.008, h - 0.012], [r - 0.03, h], [rim, h - 0.01]]));
    put(steel, turned([[rim, h - 0.01], [rim - 0.008, h - 0.02], [rim - 0.012, 0], [0.03, 0], [0.03, h - 0.025], [0, h - 0.025]]));
    for (let k = 0; k < 3; k++) put(black, new THREE.CylinderGeometry(0.007, 0.007, 0.02, 8).rotateZ(Math.PI / 2).translate(s * (h - 0.02), 0.02, 0).rotateX((k / 3) * Math.PI * 2));
    flush(roll); hubs.push({ steer, roll, front });
  }

  // ---- Steering wheel, hands and arms
  const mount = new THREE.Group(); mount.position.set(0, 0.53, -0.29); mount.rotation.x = -0.72; body.add(mount);
  const wheel = new THREE.Group(); mount.add(wheel);
  put(black, new THREE.TorusGeometry(0.15, 0.015, 12, 48), new THREE.CylinderGeometry(0.035, 0.035, 0.02, 20).rotateX(Math.PI / 2)); put(steel, box(0.27, 0.022, 0.006, 0, 0, 0), box(0.022, 0.14, 0.006, 0, -0.07, 0));
  put(red, box(0.026, 0.034, 0.034, 0, 0.15, 0)); // straight-ahead mark
  const GRIP = 0.35; // hands sit just above quarter to three
  for (const s of [-1, 1]) {
    const x = s * 0.15 * Math.cos(GRIP), y = 0.15 * Math.sin(GRIP);
    put(glove, new THREE.SphereGeometry(0.036, 16, 12).scale(0.85, 1.2, 0.85).translate(x + s * 0.012, y, 0.018)); for (let k = 0; k < 4; k++) put(glove, new THREE.CapsuleGeometry(0.011, 0.028, 4, 8).rotateZ(Math.PI / 2).translate(x, y + 0.03 - k * 0.02, -0.018));
  }
  flush(wheel);
  const UPPER = 0.29, FORE = 0.27, Y = new THREE.Vector3(0, 1, 0);
  const arms = [-1, 1].map((s) => {
    const part = (geo: THREE.BufferGeometry) => { const o = new THREE.Mesh(geo, suit); o.castShadow = o.receiveShadow = true; o.frustumCulled = false; body.add(o); return o; };
    return { s, upper: part(new THREE.CylinderGeometry(0.046, 0.056, 1, 14)), fore: part(new THREE.CylinderGeometry(0.03, 0.045, 1, 14)), joint: part(new THREE.SphereGeometry(0.046, 14, 10)), shoulder: new THREE.Vector3(s * 0.19, 0.58, 0.16) };
  });
  const hand = new THREE.Vector3(), along = new THREE.Vector3(), pole = new THREE.Vector3(), elbow = new THREE.Vector3(), d = new THREE.Vector3();
  const stretch = (o: THREE.Mesh, a: THREE.Vector3, b: THREE.Vector3) => { d.subVectors(b, a); const l = d.length(); o.position.copy(a).addScaledVector(d, 0.5); o.scale.set(1, l, 1); o.quaternion.setFromUnitVectors(Y, d.divideScalar(l)); };
  function reach() {
    mount.updateMatrix(); wheel.updateMatrix();
    for (const q of arms) {
      hand.set(q.s * 0.158, 0.05, 0.035).applyMatrix4(wheel.matrix).applyMatrix4(mount.matrix);
      along.subVectors(hand, q.shoulder); const span = along.length(), l = Math.min(span, (UPPER + FORE) * 0.985); along.divideScalar(span);
      const a = (UPPER * UPPER - FORE * FORE + l * l) / (2 * l), out = Math.sqrt(Math.max(0, UPPER * UPPER - a * a));
      pole.set(q.s * 0.8, -1, 0.1); pole.addScaledVector(along, -pole.dot(along)).normalize();
      elbow.copy(q.shoulder).addScaledVector(along, (a / l) * span).addScaledVector(pole, out);
      stretch(q.upper, q.shoulder, elbow); stretch(q.fore, elbow, hand); q.joint.position.copy(elbow);
    }
  }
  reach();
  return {
    root, body, wheel, reach, radius: 0.137, ratio: 2.8,
    cockpit(inside) { head.visible = !inside; },
    braking(on) { lamp.color.setHex(on ? 0xff2a14 : 0x3a0705); },
    spin(angle, steer) { for (const q of hubs) { q.roll.rotation.x = -angle; if (q.front) q.steer.rotation.y = steer; } },
    display() { /* a rental kart has no dashboard */ },
  };
}
