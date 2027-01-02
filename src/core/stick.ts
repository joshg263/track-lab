// Drag distance (or gamepad axis) to -1..1: a small dead zone, then a curve that is gentle near the middle.
export function axis(v: number, dead = 0.07, curve = 1) {
  const a = Math.min(1, Math.abs(v));
  return a <= dead ? 0 : Math.sign(v) * ((a - dead) / (1 - dead)) ** curve;
}
// Distance dragged as a share of full travel. Landing close to a screen edge shortens the travel on that
// side, so full lock or full brake can always be reached.
export function reach(from: number, to: number, size: number, range: number) {
  const d = to - from, room = d < 0 ? from : size - from;
  return Math.max(-1, Math.min(1, d / Math.max(20, Math.min(range, room - 10))));
}
// One vertical stick for both pedals: up is throttle, down is brake.
export const pedals = (up: number) => ({ gas: Math.max(0, up), brake: Math.max(0, -up) });
