import * as THREE from 'three';

// Local axes: -z forward, y up, x right. Origin on the ground under the centre of mass.
export interface CarModel { root: THREE.Group; wheel: THREE.Object3D; body: THREE.Group; spin(angle: number, steer: number): void; display(gear: number, kmh: number, rpm: number): void }

export function buildCar(): CarModel {
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const red = new THREE.MeshStandardMaterial({ color: 0xc92a1c, roughness: 0.32, metalness: 0.15 });
  const white = new THREE.MeshStandardMaterial({ color: 0xeceae2, roughness: 0.4 });
  const carbon = new THREE.MeshStandardMaterial({ color: 0x17191b, roughness: 0.55, metalness: 0.2 });
  const rubber = new THREE.MeshStandardMaterial({ color: 0x131313, roughness: 0.92 });
  const glove = new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 0.8 });
  const add = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0, p: THREE.Object3D = body) => { const o = new THREE.Mesh(g, m); o.position.set(x, y, z); o.castShadow = true; p.add(o); return o; };
  // Lofted tube through rectangular sections [z, half width, bottom, top].
  const loft = (secs: number[][], mat: THREE.Material) => {
    const pos: number[] = [], idx: number[] = [], m = 12;
    for (const [z, w, b, t] of secs) for (let k = 0; k < m; k++) {
      const a = (k / m) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), e = 0.55;
      pos.push(Math.sign(c) * Math.abs(c) ** e * w, (b + t) / 2 + (Math.sign(s) * Math.abs(s) ** e * (t - b)) / 2, z);
    }
    for (let r = 0; r < secs.length - 1; r++) for (let k = 0; k < m; k++) { const a = r * m + k, b = r * m + ((k + 1) % m); idx.push(a, a + m, b, b, a + m, b + m); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const d = mat.clone(); d.side = THREE.DoubleSide; return add(g, d);
  };
  loft([[-3.05, 0.09, 0.2, 0.3], [-2.6, 0.15, 0.2, 0.42], [-1.9, 0.21, 0.18, 0.54], [-1.15, 0.27, 0.12, 0.57], [-0.72, 0.31, 0.1, 0.59]], red);
  loft([[-0.72, 0.3, 0.1, 0.36], [0.45, 0.34, 0.08, 0.36]], carbon);
  for (const s of [-1, 1]) {
    const side = loft([[-0.74, 0.028, 0.34, 0.585], [-0.3, 0.034, 0.3, 0.6], [0.5, 0.04, 0.3, 0.68]], red); side.position.x = s * 0.33;
    const pad = loft([[-0.5, 0.016, 0.42, 0.575], [0.5, 0.03, 0.42, 0.65]], rubber); pad.position.x = s * 0.285;
  }
  loft([[0.5, 0.33, 0.1, 0.95], [1.2, 0.26, 0.1, 0.9], [2.3, 0.1, 0.15, 0.5]], red);
  for (const s of [-1, 1]) { const o = add(new THREE.BoxGeometry(0.42, 0.42, 1.9), red, s * 0.56, 0.32, 0.75); o.rotation.y = s * 0.08; }
  add(new THREE.BoxGeometry(1.5, 0.05, 3.6), carbon, 0, 0.07, 0.2);
  for (const [z, y] of [[-3.05, 0.13], [-2.86, 0.18], [-2.7, 0.24]]) add(new THREE.BoxGeometry(1.86, 0.025, 0.2), y > 0.2 ? red : white, 0, y, z);
  for (const s of [-1, 1]) { add(new THREE.BoxGeometry(0.03, 0.24, 0.6), red, s * 0.94, 0.2, -2.88); add(new THREE.BoxGeometry(0.03, 0.75, 0.5), carbon, s * 0.5, 0.72, 2.35); }
  add(new THREE.BoxGeometry(1.0, 0.04, 0.36), carbon, 0, 0.9, 2.3); add(new THREE.BoxGeometry(1.0, 0.04, 0.2), red, 0, 1.03, 2.5);
  // Mirrors
  for (const s of [-1, 1]) { const o = add(new THREE.BoxGeometry(0.19, 0.075, 0.06), carbon, s * 0.62, 0.68, -0.78); o.rotation.y = -s * 0.2; add(new THREE.BoxGeometry(0.2, 0.012, 0.03), carbon, s * 0.45, 0.63, -0.78); }
  // Halo
  const hoop = new THREE.CatmullRomCurve3([[-0.34, 0.7, 0.6], [-0.37, 0.97, 0.1], [-0.27, 1.05, -0.5], [0, 1.06, -0.76], [0.27, 1.05, -0.5], [0.37, 0.97, 0.1], [0.34, 0.7, 0.6]].map((p) => new THREE.Vector3(...(p as [number, number, number]))));
  add(new THREE.TubeGeometry(hoop, 48, 0.021, 8), carbon);
  const strut = add(new THREE.CylinderGeometry(0.01, 0.016, 0.52, 8), carbon, 0, 0.81, -0.87); strut.rotation.x = 0.42;
  // Suspension
  for (const s of [-1, 1]) for (const [z, y0, y1] of [[-1.72, 0.45, 0.45], [-2.0, 0.42, 0.28], [-1.85, 0.25, 0.25]]) {
    const a = new THREE.Vector3(s * 0.18, y0, z + 0.12), b = new THREE.Vector3(s * 0.72, y1, -1.92);
    const o = add(new THREE.CylinderGeometry(0.014, 0.014, a.distanceTo(b), 6), carbon); o.position.copy(a).add(b).multiplyScalar(0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), b.sub(a).normalize());
  }
  // Tyres, with a band so you can see them turn
  const hubs: { steer: THREE.Group; roll: THREE.Group; front: boolean }[] = [];
  for (const front of [true, false]) for (const s of [-1, 1]) {
    const steer = new THREE.Group(), roll = new THREE.Group(), w = front ? 0.32 : 0.41, r = 0.36;
    steer.position.set(s * (front ? 0.84 : 0.79), r, front ? -1.92 : 1.62); steer.add(roll); root.add(steer);
    const prof = [[r * 0.62, -w / 2], [r * 0.94, -w / 2], [r, -w / 2 + 0.05], [r, w / 2 - 0.05], [r * 0.94, w / 2], [r * 0.62, w / 2]].map(([a, b]) => new THREE.Vector2(a, b));
    add(new THREE.LatheGeometry(prof, 36).rotateZ(Math.PI / 2), rubber, 0, 0, 0, roll);
    add(new THREE.CylinderGeometry(r * 0.62, r * 0.62, w * 0.9, 20).rotateZ(Math.PI / 2), carbon, 0, 0, 0, roll);
    for (const e of [-1, 1]) for (let k = 0; k < 2; k++) { const arc = add(new THREE.RingGeometry(r * 0.76, r * 0.84, 20, 1, k * Math.PI, 2.2).rotateY((e * Math.PI) / 2), new THREE.MeshBasicMaterial({ color: 0xd9b21d, side: THREE.DoubleSide }), e * (w / 2 + 0.003), 0, 0, roll); arc.castShadow = false; }
    hubs.push({ steer, roll, front });
  }
  // Steering wheel with a live display
  const wheelMount = new THREE.Group(); wheelMount.position.set(0, 0.6, -0.42); wheelMount.rotation.x = -0.3; wheelMount.scale.setScalar(1.12); body.add(wheelMount);
  const wheel = new THREE.Group(); wheelMount.add(wheel);
  add(new THREE.BoxGeometry(0.21, 0.125, 0.025), carbon, 0, 0, 0, wheel);
  for (const s of [-1, 1]) {
    add(new THREE.CapsuleGeometry(0.018, 0.1, 4, 8), rubber, s * 0.125, -0.005, 0.005, wheel);
    const h = add(new THREE.CapsuleGeometry(0.03, 0.045, 4, 10), glove, s * 0.13, -0.005, 0.022, wheel); h.rotation.z = s * 0.15;
    for (let k = 0; k < 3; k++) add(new THREE.CylinderGeometry(0.006, 0.006, 0.01, 10).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: [0x3aa65a, 0xe0a72c, 0x3a78c2][k] }), s * 0.087, 0.035 - k * 0.034, 0.016, wheel);
  }
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 160;
  const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
  add(new THREE.PlaneGeometry(0.125, 0.078), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }), 0, 0.006, 0.0135, wheel).castShadow = false;
  const g = cv.getContext('2d')!;
  let last = '';
  return {
    root, body, wheel,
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
