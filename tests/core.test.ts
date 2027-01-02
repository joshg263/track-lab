import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { Terrain } from '../src/core/terrain.ts';
import { buildTrack, type Layout, type Track } from '../src/core/track.ts';
import { KART_TRACK, RAVINE, TERRACES, fromControlPoints } from '../src/core/layouts.ts';
import { ASSUME, DEPTH_MAX } from '../src/core/runoff.ts';
import { placeStands } from '../src/core/stands.ts';
import { surfaceAt } from '../src/core/track.ts';
import { decodeLayout, encodeLayout, snap } from '../src/core/share.ts';
import { PIT, inLane } from '../src/core/pits.ts';
import { APEX, EXIT } from '../src/core/kerbs.ts';
import { feelOf, iphone, knocks, motors, steeringWeight } from '../src/core/feel.ts';
import { axis, pedals, reach } from '../src/core/stick.ts';
import { Car, autopilot } from '../src/core/car.ts';
import { RULE_SETS, checkKart, type Check, type RuleSet } from '../src/core/rules.ts';
import { KART } from '../src/core/vehicle.ts';

const dir = new URL('../data/sites/nishiwaki_basin/', import.meta.url);
const json = (f: string) => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8'));
const bin = fs.readFileSync(new URL('terrain.bin', dir));
const terrain = new Terrain(new Float32Array(bin.buffer.slice(bin.byteOffset, bin.byteOffset + bin.length)), json('terrain.json'), json('scene.json').frame);
const ground = (x: number, y: number) => terrain.sample(x, y);
let ring: Track;

const lap = (t: Track, limit: number) => {
  const car = new Car(t);
  car.place(t.length - 200);
  const dt = 1 / 240;
  let time = 0, started = false, last = car.s, maxErr = 0, hits = 0, maxLat = 0, maxBrake = 0, off = 0;
  while (time < limit) {
    car.step(autopilot(car), dt);
    if (car.hit > 0) hits++;
    const s = car.s;
    if (last > t.length * 0.9 && s < t.length * 0.1) { if (started) return { time, maxErr, hits, maxLat, maxBrake, off }; started = true; time = 0; }
    if (started) {
      time += dt; maxErr = Math.max(maxErr, Math.abs(car.l - t.line[car.i]));
      maxLat = Math.max(maxLat, Math.abs(car.ay)); maxBrake = Math.max(maxBrake, -car.ax);
      if (Math.abs(car.l) > t.half + 1.3) off++;
    } else time += dt * 0;
    last = s;
  }
  return { time: Infinity, maxErr, hits, maxLat, maxBrake, off, at: car.s };
};

test('Ravine Ring is a buildable F1-scale lap', () => {
  const t0 = performance.now();
  ring = buildTrack(RAVINE, ground);
  console.log({ ms: Math.round(performance.now() - t0), length: ring.length | 0, lap: ring.lapTime, top: ring.topSpeed * 3.6, grade: ring.maxGrade, climb: ring.climb | 0, cut: ring.cut | 0, fill: ring.fill | 0, maxCut: ring.maxCut, maxFill: ring.maxFill, ok: ring.profileOk });
  console.log(ring.corners.map((c) => `${c.index}:${c.s | 0}m R${c.radius | 0} ${(c.speed * 3.6) | 0}`).join('  '));
  assert.equal(ring.crossing, null);
  assert.ok(ring.length > 3500 && ring.length < 6000);
  assert.ok(ring.topSpeed * 3.6 > 290 && ring.topSpeed * 3.6 < 345);
  assert.ok(ring.maxGrade < 16);
});

test('no car leaves the ground at the predicted speeds', () => {
  for (let i = 0; i < ring.n; i++) assert.ok(9.8 + ring.kv[i] * ring.speed[i] ** 2 > 0);
});

test('autopilot laps on the road, close to the estimate, with F1-like g', () => {
  const r = lap(ring, 200);
  console.log(r, 'estimate', ring.lapTime);
  assert.equal(r.hits, 0);
  assert.equal(r.off, 0);
  assert.ok(Math.abs(r.time / ring.lapTime - 1) < 0.08);
  assert.ok(r.maxLat > 30 && r.maxLat < 60);
  assert.ok(r.maxBrake > 25 && r.maxBrake < 65);
});

test('earlier layouts still load and can be driven', () => {
  for (const f of ['layout_a_straight_hairpin', 'layout_b_elevation_sweep', 'layout_c_arena', 'edits/version-1']) {
    const t0 = performance.now();
    const t = buildTrack(fromControlPoints(f, json(`layouts/${f}.json`)), ground);
    const ms = Math.round(performance.now() - t0);
    const r = lap(t, 260);
    console.log(f, { ms, length: t.length | 0, est: t.lapTime, drove: r.time, err: r.maxErr, hits: r.hits, grade: t.maxGrade, ok: t.profileOk, crossing: t.crossing });
    assert.ok(Number.isFinite(r.time), f);
  }
});

test('hitting the wall never strands the car', () => {
  const car = new Car(ring);
  car.place(100, 60);
  for (let i = 0; i < 240 * 3; i++) car.step({ steer: 1, throttle: 1, brake: 0 }, 1 / 240);
  const from = car.s;
  for (let i = 0; i < 240 * 6; i++) car.step(autopilot(car, 0.6), 1 / 240);
  assert.ok(Number.isFinite(car.x) && car.vx > 8 && car.s !== from);
});

test('a car stopped in gravel or grass can drive itself out', () => {
  let tried = 0;
  for (const t of [ring, buildTrack(TERRACES, ground)]) for (let i = 0; i < t.n; i += 15) for (const side of [1, -1]) for (const want of ['gravel', 'grass'] as const) {
    const room = (side > 0 ? t.barL[i] : t.barR[i]) - 2;
    let l = room; while (l > t.half + 2 && surfaceAt(t, i, side * l) !== want) l -= 1;
    if (l <= t.half + 2) continue;
    const car = new Car(t); car.place(i * t.ds, 0);
    car.x = t.x[i] - t.ty[i] * side * l; car.y = t.y[i] + t.tx[i] * side * l;
    let back = false;
    for (let k = 0; k < 240 * 40 && !back; k++) { car.step(autopilot(car, 0.4), 1 / 240); back = Math.abs(car.l) < t.half; }
    assert.ok(back, `${want} at ${Math.round(i * t.ds)} m, ${l.toFixed(0)} m out, doing ${car.vx.toFixed(1)} m/s`); tried++;
  }
  assert.ok(tried > 20, String(tried));
});

test('shared links round-trip and reject bad input', () => {
  assert.deepEqual(decodeLayout(encodeLayout({ ...RAVINE, name: 'Café 鈴鹿' }), terrain), { ...RAVINE, name: 'Café 鈴鹿' });
  const picked = structuredClone(TERRACES); picked.corners[2].surf = 'gravel'; picked.stands = 11;
  assert.deepEqual(decodeLayout(encodeLayout(picked), terrain), picked);
  const old = [1, 'Old', 14, 30, 14, RAVINE.corners.map((c) => [c.x, c.y, c.r, c.bank, c.dz])];
  assert.equal(decodeLayout(btoa(JSON.stringify(old)), terrain)?.stands, 7);
  for (const bad of ['', 'nope', '%%%', btoa('[1,"x"]'), btoa('[1,"x",14,30,14,[[0,0,"a",0,0],[1,1,1,1,1],[2,2,2,2,2],[3,3,3,3,3]]]'), btoa('[1,"x",14,30,14,[[99999,0,20,0,0],[1,1,20,1,1],[2,2,20,2,2],[3,3,20,3,3]]]')]) assert.equal(decodeLayout(bad, terrain), null);
});

test('an edited layout drives the same after going through a link', () => {
  const l = structuredClone(TERRACES); l.corners.forEach((c, i) => { c.x += Math.sin(i) * 9.37; c.y += Math.cos(i) * 7.91; });
  snap(l); const there = decodeLayout(encodeLayout(l), terrain)!;
  assert.deepEqual(there, l);
  assert.equal(buildTrack(there, ground).lapTime, buildTrack(l, ground).lapTime);
});

test('braking hard while turning on keys does not spin the car', () => {
  for (const v of [30, 50, 75]) for (const brake of [0, 1]) {
    const car = new Car(ring);
    car.place(ring.length - 400, v);
    let worst = 0;
    for (let i = 0; i < 240; i++) { car.step({ steer: Math.floor(i / 60) % 2 ? -1 : 1, throttle: 1 - brake, brake }, 1 / 240); if (car.vx > 8 && !car.hit) worst = Math.max(worst, Math.abs(Math.atan2(car.vy, car.vx))); }
    assert.ok(worst < 0.4, `slid ${worst.toFixed(2)} rad from ${v} m/s, brake ${brake}`);
  }
});

let folded: Track;
test('Terraces: folded lap that drives, with room for its run-off', () => {
  folded = buildTrack(TERRACES, ground);
  const r = lap(folded, 260);
  console.log(r, 'estimate', folded.lapTime);
  assert.equal(folded.crossing, null); assert.ok(folded.profileOk);
  assert.equal(r.hits, 0); assert.equal(r.off, 0);
  assert.ok(Math.abs(r.time / folded.lapTime - 1) < 0.08);
  assert.deepEqual(folded.runoff!.corners.filter((c) => !c.ok), []);
});

test('run-off follows approach speed, stays in range and never overlaps the track', () => {
  assert.deepEqual(ring.runoff!.corners.filter((c) => !c.ok), []);
  const big = folded.runoff!.corners;
  for (const c of big) { assert.ok(c.have <= DEPTH_MAX + 1); assert.ok(c.hit <= ASSUME.absorb * 1.1); }
  // Same corner, much slower arrival: a kink just before the first turn takes speed off.
  const slow = structuredClone(TERRACES); slow.corners.splice(18 + 1, 0, { x: -905, y: 440, r: 20, bank: 0, dz: 0 }, { x: -790, y: 500, r: 20, bank: 0, dz: 0 });
  const s = buildTrack(slow, ground), a = big.find((c) => c.index === 0)!, b = s.runoff!.corners.find((c) => c.index === 0)!;
  console.log('turn 1 arriving', a.approach * 3.6, 'needs', a.want, '| arriving', b.approach * 3.6, 'needs', b.want);
  assert.ok(b.approach < a.approach - 10 && b.want < a.want - 15);
  for (const t of [ring, folded]) for (let i = 0; i < t.n; i += 5) for (const [bar, side] of [[t.barL[i], 1], [t.barR[i], -1]]) {
    const x = t.x[i] - t.ty[i] * bar * side, y = t.y[i] + t.tx[i] * bar * side;
    for (let j = 0; j < t.n; j += 2) assert.ok(Math.hypot(t.x[j] - x, t.y[j] - y) > t.half, `barrier at ${i} is on the track at ${j}`);
  }
  assert.equal(surfaceAt(folded, 0, 0), 'road');
});

test('grandstands sit clear of the barriers and see more on the folded lap', () => {
  const inside = (x: number, y: number) => terrain.inside(x, y, 40);
  const mean = [ring, folded].map((t) => {
    const g = placeStands(t, ground, inside, 8);
    assert.equal(g.filter((q) => q.main).length, 1); assert.ok(g.length >= 6);
    for (const q of g) for (let i = 0; i < t.n; i += 3) {
      const l = -(q.x - t.x[i]) * t.ty[i] + (q.y - t.y[i]) * t.tx[i];
      assert.ok(Math.hypot(q.x - t.x[i], q.y - t.y[i]) >= (l > 0 ? t.barL[i] : t.barR[i]));
    }
    return g.reduce((a, q) => a + q.corners, 0) / g.length;
  });
  console.log('corners per seat', mean);
  assert.ok(mean[1] > mean[0] * 1.5);
  assert.deepEqual(placeStands(folded, ground, inside, 0), []);
});

test('racing line uses the road, and every kerb is where the line meets the edge', () => {
  for (const t of [ring, folded]) {
    const wide = t.half - 1, used = t.corners.filter((c) => {
      const i = Math.round(c.s / t.ds), m = Math.round(50 / t.ds); let hi = -99, lo = 99;
      for (let d = -m; d <= m; d++) { const l = t.line[(i + d + t.n) % t.n]; hi = Math.max(hi, l); lo = Math.min(lo, l); }
      return Math.max(hi, -lo) > wide - 0.5;
    });
    assert.ok(used.length >= t.corners.length * 0.9, `${used.length} of ${t.corners.length} corners reach an edge`);
    let apex = 0, exit = 0;
    for (const [k, side] of [[t.kerbL, 1], [t.kerbR, -1]] as const) for (let i = 0; i < t.n; i++) {
      assert.ok(Math.abs(t.line[i]) <= t.half + 0.1);
      if (!k[i] || k[i] === k[(i + t.n - 1) % t.n]) continue;
      let near = -99; for (let d = 0; k[(i + d) % t.n] === k[i]; d++) near = Math.max(near, t.line[(i + d) % t.n] * side);
      assert.ok(near > t.half - 1.6, `kerb at ${i} is ${(t.half - near).toFixed(1)} m from the line`);
      if (k[i] === APEX) apex++; if (k[i] === EXIT) exit++;
    }
    assert.ok(apex >= t.corners.length * 0.5 && exit >= 4);
  }
});

test('pit lane is wide enough, clear of the track, and can be driven end to end', () => {
  for (const pit of ['left', 'right'] as const) {
    const t = buildTrack({ ...TERRACES, pit }, ground, false, (x, y) => terrain.inside(x, y, 45)), p = t.pit!;
    assert.equal(p.side, pit === 'left' ? 1 : -1);
    assert.equal(p.width[0], PIT.lane); assert.ok(PIT.lane >= 12);
    const g = placeStands(t, ground, (x, y) => terrain.inside(x, y, 40), 8), main = g.find((q) => q.main)!;
    assert.ok(main.modules >= 8, 'one long main stand');
    assert.ok((-(main.x - t.x[0]) * t.ty[0] + (main.y - t.y[0]) * t.tx[0]) * p.side < 0, 'opposite the pits');
    const car = new Car(t); car.place(t.length + p.from - 20); car.vx = 22;
    let inside = 0, top = 0, hits = 0;
    for (let q = 0; q < 240 * 60; q++) {
      const i = car.i, s = car.s > t.length / 2 ? car.s - t.length : car.s; if (s > p.to) break;
      const aim = (i + 8) % t.n, goal = (p.width[aim] ? p.centre[aim] : t.half - 2.4) * p.side, x = t.x[aim] - t.ty[aim] * goal, y = t.y[aim] + t.tx[aim] * goal;
      const e = Math.atan2(y - car.y, x - car.x) - car.heading;
      car.step({ steer: Math.max(-1, Math.min(1, Math.atan2(Math.sin(e), Math.cos(e)) * 6)), throttle: 0.5, brake: 0 }, 1 / 240);
      if (car.hit) hits++; if (inLane(p, car.i, car.l)) inside++; if (car.inPit && s > p.boxFrom && s < p.boxTo) top = Math.max(top, car.vx);
    }
    console.log('pit', pit, 'seconds in lane', inside / 240, 'top', top * 3.6, 'hits', hits);
    assert.ok(inside > 240 * 8 && hits === 0); assert.ok(top > 15 && top < PIT.limit + 1);
  }
  assert.equal(buildTrack({ ...TERRACES, pit: 'none' }, ground).pit, null);
  assert.equal(decodeLayout(encodeLayout({ ...TERRACES, pit: 'left' }), terrain)!.pit, 'left');
  assert.equal(decodeLayout(encodeLayout(TERRACES), terrain)!.pit, undefined);
});

test('drag sticks: rest is neutral, full travel is reachable, up is throttle and down is brake', () => {
  assert.equal(axis(0.05), 0); assert.equal(axis(1, 0.07, 1.4), 1); assert.equal(axis(-2), -1);
  assert.ok(axis(0.5, 0.07, 1.4) < 0.5);
  assert.equal(reach(200, 264, 800, 64), 1); assert.equal(reach(200, 168, 800, 64), -0.5);
  assert.equal(reach(360, 390, 400, 64), 1); // thumb landed 40 px from the edge
  assert.deepEqual(pedals(0.6), { gas: 0.6, brake: 0 }); assert.deepEqual(pedals(-1), { gas: 0, brake: 1 });
});

test('feel: steering builds then goes light, and slip, kerbs and brakes each say something', () => {
  const w = (q: number) => steeringWeight(q);
  assert.ok(w(0) === 0 && w(0.25) > 0.5 && w(0.4) > 0.95); assert.ok(w(0.9) < w(0.6) && w(1.1) < 0.35 && w(1.3) === 0);
  const car = new Car(folded), i = Math.round(60 / folded.ds); car.place(60, 50);
  for (let q = 0; q < 60; q++) car.step({ steer: 0, throttle: 0.3, brake: 0 }, 1 / 240);
  const calm = feelOf(car), m = motors(calm, 0); assert.ok(calm.front < 0.3 && !calm.kerbL && !calm.kerbR && m.big === 0 && m.small === 0);
  for (let q = 0; q < 120; q++) car.step({ steer: 1, throttle: 0, brake: 0 }, 1 / 240);
  const lean = feelOf(car); assert.ok(lean.front > 0.6 && motors(lean, 0).small > 0);
  car.place(60, 60); for (let q = 0; q < 60; q++) car.step({ steer: 0, throttle: 0, brake: 1 }, 1 / 240);
  const straight = car.lock; for (let q = 0; q < 60; q++) car.step({ steer: 1, throttle: 0, brake: 1 }, 1 / 240);
  assert.ok(straight < 0.1 && car.lock > 0.3, `brakes: straight ${straight}, turning ${car.lock}`);
  // iPhone app: every figure stays in range, grip builds, and a gear change knocks.
  const buzz = (o: object, shift = false) => iphone({ ...calm, ...o }, 0.01, 0, 0, shift);
  assert.ok(buzz({ front: 0.9 })[0] > buzz({ front: 0.5 })[0] && buzz({ front: 0.5 })[0] > buzz({ front: 0.2 })[0]);
  assert.ok(buzz({ kerbL: true })[2] > 0.5 && buzz({}, true)[4] > 0);
  for (const o of [{ front: 9, rear: 9, lock: 1, spin: 1, rough: 1, hit: 1, kerbR: true }, { speed: 0 }]) assert.ok(buzz(o).every((v) => v >= 0 && v <= 1));
  // A long scrape is one knock, a second impact is another, and a much harder one always gets through.
  const knock = knocks(); let n = 0; for (let i = 0; i < 60; i++) n += +(knock(0.3, i / 60) > 0);
  assert.equal(n, 1); assert.equal(knock(0.9, 1.01), 0.9); assert.equal(knock(0, 1.2), 0); assert.equal(knock(0.3, 1.6), 0.3);
  // One wheel on a kerb is enough.
  const k = folded.kerbL.findIndex((v) => v > 0); car.place(k * folded.ds, 40); car.i = k; car.l = folded.half - 0.6;
  assert.ok(feelOf(car).kerbL && !feelOf(car).kerbR && motors(feelOf(car), 0).big > 0.5); assert.ok(i > 0);
});

const checks = (change: (l: Layout) => void = () => {}, rules: RuleSet = 'fia3') => { const l = structuredClone(KART_TRACK); l.rules = rules; change(l); return checkKart(buildTrack(l, ground), l); };
const failed = (c: Check[]) => c.filter((q) => !q.ok).map((q) => q.label);
// The start straight runs along the top of the map between the last corner and the first.
const stretch = (m: number) => (l: Layout) => { const n = l.corners.length; for (const i of [0, 1]) l.corners[i].x -= m; for (const i of [n - 2, n - 1]) l.corners[i].x += m; };

test('kart track passes every rule set, and each limit says where it comes from', () => {
  for (const r of RULE_SETS) {
    const c = checks(undefined, r.id); assert.deepEqual(failed(c), [], r.name);
    assert.ok(c.length >= 10 && c.every((q) => !q.source || q.source.url?.startsWith('https://')));
    assert.deepEqual(c.filter((q) => !q.source).map((q) => q.label), ['Run-off']);
  }
});

test('kart rules catch a track that breaks them', () => {
  const grow = (k: number) => (l: Layout) => { for (const c of l.corners) { c.x = -680 + (c.x + 680) * k; c.y = -160 + (c.y + 160) * k; } };
  assert.ok(failed(checks(grow(0.6))).includes('Length'));
  assert.ok(failed(checks(grow(1.6))).includes('Length'));
  assert.ok(failed(checks((l) => { l.width = 6; })).includes('Width'));
  assert.ok(failed(checks((l) => { l.width = 13; }, 'jaf-national')).includes('Width'));
  assert.ok(failed(checks(stretch(-25))).includes('Start straight'));
  assert.ok(failed(checks(stretch(12))).includes('Longest straight'));
  assert.ok(!failed(checks(stretch(12), 'fia1')).includes('Longest straight'), 'Grade 1 allows a longer one');
  assert.ok(failed(checks((l) => { for (const c of l.corners) c.bank = 8; })).includes('Banking'));
  // Push the leg into turn 3 down onto the one below it.
  assert.ok(failed(checks((l) => { l.corners[1].y -= 26; l.corners[2].y -= 26; l.corners[2].x += 6; })).includes('Between stretches of track'));
  // A long straight into a tight turn, with another stretch of track 13 m behind it: no room for enough run-off.
  const boxedIn = checks((l) => { l.width = 5; l.corners = [[-940, -100], [-640, -100], [-640, -200], [-627, -200], [-627, -40], [-940, -40]].map(([x, y]) => ({ x, y, r: 6, bank: 0, dz: 0 })); });
  assert.ok(failed(boxedIn).includes('Run-off'));
});

test('the autopilot laps the kart track on the road, near the estimate, at kart speeds', () => {
  const t = buildTrack(KART_TRACK, ground), r = lap(t, 120); console.log(r, 'estimate', t.lapTime);
  assert.equal(t.spec, KART); assert.equal(t.pit, null);
  assert.equal(r.hits, 0); assert.equal(r.off, 0); assert.ok(Math.abs(r.time / t.lapTime - 1) < 0.08);
  assert.ok(t.topSpeed * 3.6 > 60 && t.topSpeed * 3.6 <= 75); assert.ok(r.maxLat > 8 && r.maxLat < 16);
  const edited = structuredClone(KART_TRACK); edited.corners[13].r = 14; assert.notEqual(buildTrack(edited, ground).lapTime, t.lapTime);
  const { kind: _, rules: __, ...asCar } = KART_TRACK; assert.ok(buildTrack({ ...asCar, width: 10 }, ground).lapTime < t.lapTime * 0.8, 'a car is much quicker round it');
});

test('a kart can be driven on keys without spinning, and crawls out of gravel', () => {
  const t = buildTrack(KART_TRACK, ground);
  for (const v of [8, 14, 20]) for (const brake of [0, 1]) {
    const car = new Car(t); car.place(t.length - 80, v); let worst = 0;
    for (let i = 0; i < 240; i++) { car.step({ steer: Math.floor(i / 60) % 2 ? -1 : 1, throttle: 1 - brake, brake }, 1 / 240); if (car.vx > 4 && !car.hit) worst = Math.max(worst, Math.abs(Math.atan2(car.vy, car.vx))); }
    assert.ok(worst < 0.5, `slid ${worst.toFixed(2)} rad from ${v} m/s, brake ${brake}`);
  }
  for (let i = 0; i < t.n; i += 40) for (const side of [1, -1]) {
    const l = (side > 0 ? t.barL[i] : t.barR[i]) - 1, car = new Car(t); car.place(i * t.ds, 0);
    car.x = t.x[i] - t.ty[i] * side * l; car.y = t.y[i] + t.tx[i] * side * l; let back = false;
    for (let k = 0; k < 240 * 30 && !back; k++) { car.step(autopilot(car, 0.5), 1 / 240); back = Math.abs(car.l) < t.half; }
    assert.ok(back, `${surfaceAt(t, i, side * l)} at ${i} m`);
  }
});

test('kart links keep their venue, rules and width, and car links stay car links', () => {
  const l = structuredClone(KART_TRACK); l.width = 7; l.rules = 'jaf-semi'; l.corners[2].r = 7;
  assert.deepEqual(decodeLayout(encodeLayout(l), terrain), l);
  assert.equal(decodeLayout(encodeLayout(RAVINE), terrain)!.kind, undefined);
  const narrow = [2, 'Narrow', 6, 30, 3, RAVINE.corners.map((c) => [c.x, c.y, 7, 0, 0]), 5], car = decodeLayout(btoa(JSON.stringify(narrow)), terrain)!;
  assert.deepEqual([car.width, car.grade, car.corners[0].r], [10, 5, 14]);
});
