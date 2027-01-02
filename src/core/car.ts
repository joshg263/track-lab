import { G, loadPerKg, peakSlip, wheelbase, type Vehicle } from './vehicle.ts';
import { PIT, inLane } from './pits.ts';
import { sectionHeight, surfaceAt, type Track, type Under } from './track.ts';

export interface Controls { steer: number; throttle: number; brake: number } // steer: left positive, -1..1
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const mod = (i: number, n: number) => ((i % n) + n) % n;

export class Car {
  x = 0; y = 0; heading = 0;
  vx = 0; vy = 0; yaw = 0;
  steer = 0;                 // road wheel angle
  i = 0; l = 0;              // nearest station, metres left of centre
  z = 0; along = 0;
  ax = 0; ay = 0; az = G;
  gear = 1; rpm = 5000;
  front = 0; rear = 0;       // slip angle as a share of the angle where grip peaks
  lock = 0; spin = 0;        // how far brake or throttle asks for more than the tyres have, 0..1
  slip = 0; surface: Under = 'road';
  hit = 0;                   // impact speed this step
  throttle = 0; brake = 0;
  track: Track;
  spec: Vehicle;

  constructor(track: Track) { this.track = track; this.spec = track.spec; }

  place(s: number, speed?: number) {
    const t = this.track, i = mod(Math.round(s / t.ds), t.n), l = t.line[i];
    this.x = t.x[i] - t.ty[i] * l; this.y = t.y[i] + t.tx[i] * l;
    this.heading = Math.atan2(t.ty[i], t.tx[i]);
    this.i = i; this.vx = speed ?? t.speed[i] * 0.9;
    this.vy = this.yaw = this.steer = this.ax = this.ay = this.hit = 0;
    this.gear = 1; this.locate();
    while (this.gear < this.spec.gears.length && this.vx > this.spec.gears[this.gear - 1] * 0.97) this.gear++;
  }

  get s() { return mod(this.i * this.track.ds + this.along, this.track.length); }
  get speed() { return Math.hypot(this.vx, this.vy); }

  private locate() {
    const t = this.track;
    let best = Infinity, bi = this.i;
    for (let d = -12; d <= 12; d++) {
      const j = mod(this.i + d, t.n), q = (this.x - t.x[j]) ** 2 + (this.y - t.y[j]) ** 2;
      if (q < best) { best = q; bi = j; }
    }
    this.i = bi;
    const dx = this.x - t.x[bi], dy = this.y - t.y[bi];
    this.along = dx * t.tx[bi] + dy * t.ty[bi];
    this.l = -dx * t.ty[bi] + dy * t.tx[bi];
    this.z = sectionHeight(t, bi, this.l) + t.grade[bi] * this.along;
    this.surface = surfaceAt(t, bi, this.l);
  }

  // The limiter line is 40 m before the pit wall starts.
  get inPit() { const p = this.track.pit, i = this.i; return !!p && inLane(p, i, this.l) && !!(p.wall[i] || p.wall[(i + Math.round(40 / this.track.ds)) % this.track.n]); }

  step(c: Controls, dt: number) {
    // Pit limiter: 80 km/h between the walls.
    if (this.inPit && this.vx > PIT.limit) c = { steer: c.steer, throttle: 0, brake: Math.max(c.brake, clamp((this.vx - PIT.limit) * 0.6, 0, 0.8)) };
    const CAR = this.spec, WHEELBASE = wheelbase(CAR), PEAK_SLIP = peakSlip(CAR);
    const t = this.track, m = CAR.mass, i = this.i;
    this.throttle = c.throttle; this.brake = c.brake; this.hit = 0;
    const v = Math.max(this.vx, 0.5);
    const off = this.surface === 'grass' ? 0.5 : this.surface === 'gravel' ? 0.55 : 1;
    const load = m * loadPerKg(CAR, v, t.kv[i]);
    this.az = load / m;
    const aero = CAR.downforce * v * v;
    const shift = (CAR.cgHeight / WHEELBASE) * m * this.ax;
    const nf = Math.max(200, (load - aero) * (CAR.b / WHEELBASE) + aero * CAR.aeroFront - shift);
    const nr = Math.max(200, load - nf);
    const muF = CAR.mu * off, muR = CAR.mu * 1.05 * off;

    // Steering reaches past the grip limit but not far, so keys stay usable at 300 km/h.
    const gripTurn = (CAR.mu * off * load) / m / (v * v);
    const lock = Math.min(CAR.maxSteer, WHEELBASE * gripTurn * 1.05 + PEAK_SLIP * 0.75);
    const want = clamp(c.steer, -1, 1) * lock;
    this.steer += clamp(want - this.steer, -CAR.steerRate * dt, CAR.steerRate * dt);

    const af = this.steer - Math.atan2(this.vy + CAR.a * this.yaw, v);
    const ar = -Math.atan2(this.vy - CAR.b * this.yaw, v);
    this.front = Math.abs(af) / PEAK_SLIP; this.rear = Math.abs(ar) / PEAK_SLIP; this.slip = Math.max(this.front, this.rear);
    const tyre = (q: number) => Math.sin(CAR.tyreC * Math.atan(CAR.tyreB * q));

    // Traction control and ABS leave the tyre whatever the corner is using.
    const room = (q: number) => Math.sqrt(Math.max(0.03, 1 - Math.min(1, Math.abs(q) / PEAK_SLIP) ** 2));
    const drive = Math.min((CAR.power / Math.max(v, CAR.slowest)) * c.throttle, muR * nr * room(ar) * 0.95);
    const bf = CAR.frontBrake && Math.min(c.brake * muF * nf, muF * nf * Math.max(0.12, room(af)) * CAR.frontBrake);
    const br = Math.min(c.brake * muR * nr, muR * nr * room(ar) * CAR.rearBrake);
    const asked = CAR.frontBrake ? (c.brake * muF * nf) / Math.max(1, bf) : ((c.brake * muR * nr) / Math.max(1, br)) * CAR.rearBrake;
    this.lock = clamp((asked - 1.05) / 0.8, 0, 1) * (bf + br > 0 ? 1 : 0);
    this.spin = clamp((((CAR.power / Math.max(v, CAR.slowest)) * c.throttle) / Math.max(1, drive) - 1.05) / 1.5, 0, 1);
    const moving = this.vx > 0.3 ? 1 : 0;
    const fxr = drive - br * moving, fxf = -bf * moving;
    const left = (fx: number, cap: number) => Math.sqrt(Math.max(0.05, 1 - (fx / cap) ** 2));
    const fyf = muF * nf * tyre(af) * left(fxf, muF * nf);
    const fyr = muR * nr * tyre(ar) * left(fxr, muR * nr);
    // Gravel grabs a fast car but lets a slow one crawl out, so a trip into it never ends the drive.
    const soil = this.surface === 'gravel' ? clamp(8 - (10 - this.vx) * 0.9, 1.5, 8) * m : this.surface === 'grass' ? 1.6 * m : 0;
    const resist = CAR.drag * v * v + (CAR.rolling + soil + (c.throttle < 0.05 ? CAR.coast : 0)) * moving;

    // Gravity along the slope of the road, split into car axes.
    const gx = -G * (t.grade[i] * t.tx[i] - t.camber[i] * t.ty[i]);
    const gy = -G * (t.grade[i] * t.ty[i] + t.camber[i] * t.tx[i]);
    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    const ax = (fxr + fxf * Math.cos(this.steer) - fyf * Math.sin(this.steer) - resist) / m + gx * ch + gy * sh;
    const ay = (fyr + fyf * Math.cos(this.steer)) / m - gx * sh + gy * ch;
    this.ax += (ax - this.ax) * Math.min(1, dt * 14);
    this.ay += (ay - this.ay) * Math.min(1, dt * 14);

    this.vx = Math.max(0, this.vx + (ax + this.yaw * this.vy) * dt);
    if (this.vx < 6) { // slow: roll where the wheels point
      const want2 = (this.vx * Math.tan(this.steer)) / WHEELBASE;
      this.yaw += (want2 - this.yaw) * Math.min(1, dt * 12);
      this.vy += (this.yaw * CAR.b - this.vy) * Math.min(1, dt * 12);
    } else {
      this.vy += (ay - this.yaw * this.vx) * dt;
      // Stability help: pulls the tail back in line once it steps out.
      const drift = Math.atan2(this.vy, v), over = Math.sign(drift) * Math.max(0, Math.abs(drift) - 0.05);
      this.yaw += (over * 26 - (Math.abs(over) > 0 ? this.yaw * 2.5 : 0)) * dt;
      this.yaw += ((CAR.a * fyf * Math.cos(this.steer) - CAR.b * fyr) / CAR.inertia - this.yaw * 1.2) * dt;
    }
    this.heading += this.yaw * dt;
    const c2 = Math.cos(this.heading), s2 = Math.sin(this.heading);
    this.x += (this.vx * c2 - this.vy * s2) * dt;
    this.y += (this.vx * s2 + this.vy * c2) * dt;
    this.locate();
    this.barrier();
    this.gearbox(dt);
  }

  private barrier() {
    const t = this.track, i = this.i, side = Math.sign(this.l) || 1;
    const lim = (side > 0 ? t.barL[i] : t.barR[i]) - this.spec.halfWidth - 0.2;
    let over = Math.abs(this.l) - lim, way = side;
    const p = t.pit;
    if (p && p.side === side && p.wall[i]) { // the pit wall stops you from either side
      const at = Math.abs(this.l), pad = this.spec.halfWidth + 0.2;
      if (at < p.wallAt + 1) over = at - (p.wallAt - pad);
      else if (at < p.wallAt + PIT.wall + pad) { over = p.wallAt + PIT.wall + pad - at; way = -side; }
    }
    if (over <= 0) return;
    const nx = -t.ty[i] * way, ny = t.tx[i] * way; // toward the barrier
    this.x -= nx * over; this.y -= ny * over;
    const c = Math.cos(this.heading), s = Math.sin(this.heading);
    let wx = this.vx * c - this.vy * s, wy = this.vx * s + this.vy * c;
    const out = wx * nx + wy * ny;
    if (out > 0) {
      this.hit = out;
      wx -= nx * out * 1.25; wy -= ny * out * 1.25;
      const scrub = 1 - Math.min(0.5, out * 0.02);
      wx *= scrub; wy *= scrub;
      // Turn the nose back along the wall so a hit is never a dead end.
      const road = Math.atan2(t.ty[i], t.tx[i]);
      const d = Math.atan2(Math.sin(road - this.heading), Math.cos(road - this.heading));
      this.heading += d * Math.min(0.5, 0.06 + out * 0.03);
      const c2 = Math.cos(this.heading), s2 = Math.sin(this.heading);
      this.vx = Math.max(0, wx * c2 + wy * s2);
      this.vy = -wx * s2 + wy * c2;
      this.yaw *= 0.3;
    }
    this.locate();
  }

  private gearbox(dt: number) {
    const top = this.spec.gears, [idle, range] = this.spec.rpm;
    if (this.vx > top[this.gear - 1] * 0.985 && this.gear < top.length) this.gear++;
    else if (this.gear > 1 && this.vx < top[this.gear - 2] * 0.86) this.gear--;
    const target = idle + range * clamp(this.vx / top[this.gear - 1], 0, 1.02);
    this.rpm += (target - this.rpm) * Math.min(1, dt * 22);
  }
}

// Follows the racing line in the same car, on the same tyres, as the player.
export function autopilot(car: Car, pace = 0.965): Controls {
  const CAR = car.spec, WHEELBASE = wheelbase(CAR), PEAK_SLIP = peakSlip(CAR);
  const t = car.track, v = Math.max(car.vx, 5);
  const at = (a: Float64Array, s: number) => { const f = s / t.ds, j = Math.floor(f), u = f - j; return a[mod(j, t.n)] * (1 - u) + a[mod(j + 1, t.n)] * u; };
  const s = car.s;
  const road = Math.atan2(t.ty[car.i], t.tx[car.i]);
  const travel = car.heading + Math.atan2(car.vy, v);
  const slope = (at(t.line, s + 2 * CAR.spacing) - at(t.line, s - 2 * CAR.spacing)) / (4 * CAR.spacing);
  const lead = v * 0.1;
  const psi = Math.atan2(Math.sin(travel - road - slope), Math.cos(travel - road - slope)) - at(t.k, s) * car.along;
  // Far off the road, head back at an angle rather than turning in circles.
  const reach = Math.max(CAR.kind === 'kart' ? 5 : 12, v * 0.45), err = clamp(car.l - at(t.line, s), -reach * 1.3, reach * 1.3);
  // Path curvature we need, plus corrections, then the slip needed to make that force.
  const k = at(t.lineK, s + lead) - psi * (2.2 / reach) - err * (1.6 / reach ** 2);
  const lat = (Math.abs(k) * v * v) / (CAR.mu * loadPerKg(CAR, v, t.kv[car.i]));
  const alpha = Math.sign(k) * (Math.tan(Math.asin(Math.min(0.97, lat)) / CAR.tyreC) / CAR.tyreB);
  const beta = Math.atan2(car.vy, v);
  const delta = beta + (CAR.a * car.yaw) / v + alpha;
  const gripTurn = (CAR.mu * loadPerKg(CAR, v, t.kv[car.i])) / (v * v);
  const lock = Math.min(CAR.maxSteer, WHEELBASE * gripTurn * 1.05 + PEAK_SLIP * 0.75);
  const goal = at(t.speed, s + v * 0.12) * pace;
  const dv = goal - v;
  return {
    steer: clamp(delta / lock, -1, 1),
    throttle: dv > 0 ? clamp(0.25 + dv * (CAR.kind === 'kart' ? 2.5 : 0.5), 0, 1) : clamp(0.25 + dv * 0.25, 0, 1),
    brake: dv < -0.4 ? clamp(-dv * 0.28, 0, 1) : 0,
  };
}
