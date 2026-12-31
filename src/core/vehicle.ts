// One set of numbers for both the lap estimate and the car you drive.
export const G = 9.80665;
export const CAR = {
  mass: 860,            // kg, car + driver + some fuel
  inertia: 1250,        // kg m2
  a: 1.92, b: 1.62,     // axle distances from the centre of mass, m
  cgHeight: 0.3,
  mu: 1.68,             // tyre grip
  downforce: 3.05,      // N per (m/s)^2
  drag: 1.02,           // N per (m/s)^2
  rolling: 180,         // N
  power: 740_000,       // W
  aeroFront: 0.455,
  tyreB: 24, tyreC: 1.35,
  maxSteer: 0.34,
  halfWidth: 1.0,
};
export const WHEELBASE = CAR.a + CAR.b;
export const PEAK_SLIP = Math.tan(Math.PI / 2 / CAR.tyreC) / CAR.tyreB;
export const TOP_SPEED = Math.cbrt(CAR.power / CAR.drag);

// Vertical load per kg: weight, plus downforce, plus dips (+) and crests (-).
export const loadPerKg = (v: number, kv: number) =>
  Math.max(1.5, G + (kv + CAR.downforce / CAR.mass) * v * v);
