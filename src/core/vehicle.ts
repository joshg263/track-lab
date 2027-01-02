// One set of numbers per machine, for both the lap estimate and what you drive.
export const G = 9.80665;
export type Kind = 'car' | 'kart';
export interface Vehicle {
  kind: Kind;
  mass: number; inertia: number;   // kg with the driver, kg m2
  a: number; b: number;            // axle distances from the centre of mass, m
  cgHeight: number;
  mu: number;                      // tyre grip
  downforce: number; drag: number; // N per (m/s)^2
  rolling: number; coast: number;  // N, and N of engine braking off the throttle
  power: number; slowest: number;  // W, and the speed below which the engine can't deliver it all, m/s
  top: number;                     // m/s, where power and drag balance
  aeroFront: number;
  tyreB: number; tyreC: number;
  maxSteer: number; steerRate: number;
  halfWidth: number; halfTrack: number;
  frontBrake: number; rearBrake: number; // share of each axle's grip the brakes can use
  scrub: number;                   // speed lost to tyres at an angle, per (m/s2)^2 of cornering
  brakeUse: number;                // share of all grip the lap estimate brakes with
  gears: number[];                 // m/s at the limiter
  rpm: [number, number];           // at rest, and added by the limiter
  spacing: number;                 // metres between track stations
  scale: number;                   // distances such as braking zones, against an F1 car's
  crest: number; dip: number;      // tightest vertical radii the road is fitted to, m
  startAt: number;                 // where the start line sits along its straight
}
export const CAR: Vehicle = {
  kind: 'car',
  mass: 860,            // car + driver + some fuel
  inertia: 1250,
  a: 1.92, b: 1.62,
  cgHeight: 0.3,
  mu: 1.68,
  downforce: 3.05, drag: 1.02,
  rolling: 180, coast: 900,
  power: 740_000, slowest: 12, top: Math.cbrt(740_000 / 1.02),
  aeroFront: 0.455,
  tyreB: 24, tyreC: 1.35,
  maxSteer: 0.34, steerRate: 1.9,
  halfWidth: 1.0, halfTrack: 0.95,
  frontBrake: 0.97, rearBrake: 0.76, brakeUse: 0.94, scrub: 0, // small beside 740 kW
  gears: [23, 32, 41, 50, 59, 69, 79, 93], rpm: [4200, 7800],
  spacing: 2, scale: 1, crest: 900, dip: 550, startAt: 0.55,
};
// A quick rental kart. Published figures put the fastest rentals at about 75 km/h; mass, grip, power and
// braking are our own assumptions, because no source for them was found. One gear, and brakes on the rear axle
// only. Crest and dip radii are CIK-FIA's R = V²/K at 75 km/h, with K = 15 for crests and 20 for dips.
export const KART: Vehicle = {
  kind: 'kart',
  mass: 240, inertia: 48,
  a: 0.62, b: 0.43,
  cgHeight: 0.28,
  mu: 1.25,
  downforce: 0, drag: 0.45,
  rolling: 95, coast: 110,
  power: 6_100, slowest: 5.5, top: 75 / 3.6,
  aeroFront: 0.5,
  tyreB: 19, tyreC: 1.35,
  maxSteer: 0.42, steerRate: 3.4,
  halfWidth: 0.68, halfTrack: 0.56,
  frontBrake: 0, rearBrake: 0.9, brakeUse: 0.4, scrub: 0.009,
  gears: [75 / 3.6], rpm: [1900, 4100],
  spacing: 1, scale: 0.35, crest: 375, dip: 281, startAt: 0.583,
};
export const vehicleOf = (kind?: Kind) => (kind === 'kart' ? KART : CAR);
export const wheelbase = (c: Vehicle) => c.a + c.b;
export const peakSlip = (c: Vehicle) => Math.tan(Math.PI / 2 / c.tyreC) / c.tyreB;

// Vertical load per kg: weight, plus downforce, plus dips (+) and crests (-).
export const loadPerKg = (c: Vehicle, v: number, kv: number) =>
  Math.max(1.5, G + (kv + c.downforce / c.mass) * v * v);
