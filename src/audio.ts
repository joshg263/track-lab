import { ribRate, talk, type Feel } from './core/feel.ts';

// Synthesised engine, wind and tyre noise. Nothing starts until the player drives.
export class Sound {
  private ctx?: BaseAudioContext;
  private osc: OscillatorNode[] = [];
  private tone!: BiquadFilterNode; private engine!: GainNode; private wind!: GainNode; private squeal!: GainNode; private rumble!: GainNode;
  private scrub!: GainNode; private kerb!: GainNode; private grab!: GainNode; private rib!: OscillatorNode; private thud!: GainNode; private master!: GainNode;
  on = true;
  kart = false; // one cylinder instead of six

  start(use?: BaseAudioContext) {
    if (!this.ctx) {
      const c = (this.ctx = use ?? new AudioContext());
      this.master = c.createGain(); this.master.gain.value = 0;
      const limit = c.createDynamicsCompressor(); this.master.connect(limit).connect(c.destination);
      this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.engine = c.createGain(); this.engine.gain.value = 0;
      this.tone.connect(this.engine).connect(this.master);
      [['sawtooth', 0.32], ['sawtooth', 0.22], ['square', 0.12], ['triangle', 0.4]].forEach(([type, g]) => {
        const o = c.createOscillator(), a = c.createGain(); o.type = type as OscillatorType; a.gain.value = g as number;
        o.connect(a).connect(this.tone); o.start(); this.osc.push(o);
      });
      const buf = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const noise = (type: BiquadFilterType, f: number, q: number) => {
        const s = c.createBufferSource(), b = c.createBiquadFilter(), g = c.createGain();
        s.buffer = buf; s.loop = true; b.type = type; b.frequency.value = f; b.Q.value = q; g.gain.value = 0;
        s.connect(b).connect(g).connect(this.master); s.start(); return g;
      };
this.wind = noise('bandpass', 620, 0.5); this.rumble = noise('lowpass', 110, 1);
      // Tyre and kerb cues sit at 350 Hz and up, because a phone speaker plays almost nothing lower.
      this.scrub = noise('bandpass', 700, 1.6); this.squeal = noise('bandpass', 1350, 9); this.thud = noise('bandpass', 380, 0.8);
      const beat = (f: number, q: number, rate: number) => { // noise chopped on and off
        const s = c.createBufferSource(), b = c.createBiquadFilter(), gate = c.createGain(), g = c.createGain(), o = c.createOscillator(), d = c.createGain();
        s.buffer = buf; s.loop = true; b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; gate.gain.value = 0.5; d.gain.value = 0.5; g.gain.value = 0;
        o.type = 'square'; o.frequency.value = rate; o.connect(d).connect(gate.gain); s.connect(b).connect(gate).connect(g).connect(this.master); s.start(); o.start(); return [g, o] as const;
      };
      [this.kerb, this.rib] = beat(450, 0.8, 30); [this.grab] = beat(1900, 5, 13);
    }
    if (this.ctx instanceof AudioContext) void this.ctx.resume();
    this.level();
  }
  stop() { if (this.ctx) { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); } }
  level() { if (this.ctx) this.master.gain.setTargetAtTime(this.on ? 0.42 : 0, this.ctx.currentTime, 0.05); }
update(rpm: number, throttle: number, f: Feel) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, hz = (rpm / 60) * (this.kart ? 1 : 1.5), up = (v: number) => Math.max(0, Math.min(1, v)); // V6 half-order fundamental
    // A kart's single cylinder fires too low for a phone speaker, so its note is carried by the exhaust's overtones.
    (this.kart ? [hz * 2, hz * 4.02, hz * 6, hz] : [hz, hz * 2.01, hz * 3, hz * 0.5]).forEach((q, i) => this.osc[i].frequency.setTargetAtTime(q, t, 0.015));
    this.tone.frequency.setTargetAtTime((this.kart ? 1100 + rpm * 0.25 : 500 + rpm * 0.12) + throttle * 2600, t, 0.04);
    // The engine gives way as the tyres start talking.
    const slip = Math.max(f.front, f.rear), said = talk(slip);
    this.engine.gain.setTargetAtTime((0.13 + throttle * 0.19) * (1 - 0.45 * said), t, 0.04);
    this.wind.gain.setTargetAtTime((f.speed / 90) ** 2 * 0.4, t, 0.1);
    // Front tyres scrub, rising to the limit. Rears squeal. Sliding, or too much brake or throttle, stutters.
    this.scrub.gain.setTargetAtTime(talk(f.front) * 2 + up(f.front - 1) * 0.6, t, 0.03);
    this.squeal.gain.setTargetAtTime(up((f.rear - 0.5) / 0.5) * 1.3, t, 0.03);
    this.grab.gain.setTargetAtTime(Math.max(f.lock, f.spin * 0.6, up((slip - 1) * 1.5) * 0.9) * 1.6, t, 0.02);
    const kerb = f.kerbL || f.kerbR; this.rib.frequency.setTargetAtTime(ribRate(f.speed), t, 0.02);
    this.kerb.gain.setTargetAtTime(kerb ? up(f.speed / 15) * 1.5 : 0, t, 0.012);
    this.thud.gain.setTargetAtTime(f.rough * 1.1 + f.hit * 2.5, t, 0.02); this.rumble.gain.setTargetAtTime(Math.max(f.rough, kerb ? 0.7 : 0) * 1.1, t, 0.03);
  }
}
