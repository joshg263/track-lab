import type { Car } from './car.ts';
import { surfaceAt } from './track.ts';

// What a driver would feel, worked out from the tyres. As in a racing simulator, steering weight comes from
// the tyre's self-aligning torque: it builds with cornering load, then fades just before the front lets go.
export interface Feel {
  front: number; rear: number; // slip as a share of the slip where grip peaks: 0.3 is about 3/4 of the grip, above 1 is sliding
  weight: number;              // steering weight, 0..1
  lock: number; spin: number;  // more brake or throttle than the tyres can take, 0..1
  kerbL: boolean; kerbR: boolean;
  rough: number;               // grass, gravel, kerb under the car, 0..1
  hit: number;                 // 0..1
  speed: number;
}
const unit = (v: number) => Math.min(1, Math.max(0, v));
const WHEEL = 0.95, RIB = 1.2; // half track, and spacing of the kerb stripes, m

export function steeringWeight(slip: number) {
  const force = Math.sin(1.35 * Math.atan(2.35 * slip)), trail = Math.max(0, 1 - slip / 1.25);
  return unit((force * trail) / 0.435);
}
export function feelOf(car: Car): Feel {
  const t = car.track, under = [WHEEL, -WHEEL].map((d) => { const l = car.l + d; return Math.abs(l) < t.half ? 'road' : surfaceAt(t, car.i, l); }), moving = unit((car.vx - 2) / 8);
  const loose = under.filter((u) => u === 'grass' || u === 'gravel').length * 0.3 + (under.includes('gravel') ? 0.2 : 0);
  return {
    front: car.front * moving, rear: car.rear * moving, weight: steeringWeight(car.front) * moving, lock: car.lock * moving, spin: car.spin * moving,
    kerbL: under[0] === 'kerb', kerbR: under[1] === 'kerb', rough: unit(loose) * moving, hit: unit(car.hit / 12), speed: car.vx,
  };
}
// How loudly the tyres should speak: silent below about 2/3 of the grip, 1 at the limit.
export const talk = (slip: number) => unit((slip - 0.25) / 0.75);
export const ribRate = (speed: number) => Math.min(60, Math.max(4, speed / RIB)); // kerb stripes a second

// Two motors, as in a PlayStation pad. The small one hums as the tyres load up and chatters once they slide.
// The big one is for kerbs, grass, locked brakes and impacts.
export function motors(f: Feel, now: number) {
  const slip = Math.max(f.front, f.rear), chatter = Math.sin(now * 2 * Math.PI * 11) > 0 ? 1 : 0.15;
  const small = slip > 1 ? chatter * unit(0.55 + (slip - 1) * 0.6) : 0.45 * talk(slip);
  const kerb = f.kerbL || f.kerbR ? 0.65 * unit(f.speed / 15) : 0;
  return { small: unit(Math.max(small, f.spin * 0.45)), big: unit(Math.max(kerb, f.rough * 0.7, f.lock * 0.55 * chatter, f.hit)) };
}

// One knock per impact: sliding along a wall touches it on every frame, which would feel like a buzz.
// It speaks again after a clear moment, or for something much harder.
export function knocks() {
  let last = -1, level = 0;
  return (v: number, now: number) => {
    if (v < 0.04) return 0;
    const fresh = now - last > 0.25; last = now;
    if (!fresh && v < level * 1.5) return 0;
    level = v; return v;
  };
}

// The iPhone app can vary strength and sharpness freely, so it says more than two motors can.
// Order matches ios/TrackLab/Haptics.swift: hum, its sharpness, thump, its sharpness, knock.
export function iphone(f: Feel, now: number, throttle: number, brake: number, shifted: boolean): [number, number, number, number, number] {
  const slip = Math.max(f.front, f.rear), going = unit(f.speed / 12), beat = (hz: number) => (Math.sin(now * 2 * Math.PI * hz) > 0 ? 1 : 0.1);
  // A faint engine and brake texture, then the tyres building smoothly. Past the limit it breaks into a chatter.
  const pedals = going * Math.max(throttle * 0.1, brake * 0.18), grip = slip > 1 ? unit(0.6 + (slip - 1) * 0.4) * beat(12) : 0.6 * talk(slip) ** 1.2;
  const hum = Math.max(pedals, grip, f.spin * 0.6 * beat(15));
  const kerb = f.kerbL || f.kerbR ? unit(f.speed / 12) * beat(Math.min(22, ribRate(f.speed))) : 0;
  return [unit(hum), slip > 1 ? 0.85 : 0.25 + 0.4 * talk(slip), unit(Math.max(kerb, f.rough * 0.7 * beat(9), f.lock * 0.8 * beat(14))), kerb ? 0.45 : f.lock > f.rough ? 0.8 : 0.1, Math.max(f.hit, shifted ? 0.4 : 0)];
}
