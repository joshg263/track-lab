import { motors, type Feel } from './core/feel.ts';

// Real vibration, where the browser allows it: controllers with rumble, and Android phones. iPhone Safari
// offers neither, so there the same signals reach the driver through sound and the sticks.
type Motor = { playEffect?: (type: string, o: object) => Promise<unknown>; reset?: () => Promise<unknown> };
const actuator = (pad?: Gamepad | null) => (pad as unknown as { vibrationActuator?: Motor } | null | undefined)?.vibrationActuator;
export class Rumble {
  on = true;
  private next = 0; private live = false;
  update(f: Feel, pad: Gamepad | null | undefined, phone: boolean) {
    const now = performance.now(); if (!this.on || now < this.next) return;
    this.next = now + 45; const m = motors(f, now / 1000), a = actuator(pad);
    if (a?.playEffect) { this.live = true; a.playEffect('dual-rumble', { duration: 110, strongMagnitude: m.big, weakMagnitude: m.small }).catch(() => {}); }
    else if (phone && 'vibrate' in navigator) {
      // Phone motors are only on or off, so strength is how much of each beat is on.
      const p = Math.max(m.big, m.small * 0.8), beat = 24, on = Math.round(beat * p);
      if (on >= 5) { this.live = true; this.next = now + 90; navigator.vibrate([on, beat - on + 1, on, beat - on + 1, on, beat - on + 1, on]); } else if (this.live) this.stop(pad);
    }
  }
  stop(pad?: Gamepad | null) { if (!this.live) return; this.live = false; actuator(pad)?.reset?.().catch(() => {}); if ('vibrate' in navigator) navigator.vibrate(0); }
}
export const canRumble = (pad?: Gamepad | null) => !!actuator(pad)?.playEffect || (matchMedia('(pointer: coarse)').matches && 'vibrate' in navigator);
