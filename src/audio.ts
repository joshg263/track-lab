// Synthesised engine, wind and tyre noise. Nothing starts until the player drives.
export class Sound {
  private ctx?: AudioContext;
  private osc: OscillatorNode[] = [];
  private tone!: BiquadFilterNode; private engine!: GainNode; private wind!: GainNode; private squeal!: GainNode; private rumble!: GainNode; private master!: GainNode;
  on = true;

  start() {
    if (!this.ctx) {
      const c = (this.ctx = new AudioContext());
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
      this.wind = noise('bandpass', 620, 0.5); this.squeal = noise('bandpass', 1150, 9); this.rumble = noise('lowpass', 110, 1);
    }
    void this.ctx.resume();
    this.level();
  }
  stop() { if (this.ctx) { this.master.gain.setTargetAtTime(0, this.ctx.currentTime, 0.05); } }
  level() { if (this.ctx) this.master.gain.setTargetAtTime(this.on ? 0.42 : 0, this.ctx.currentTime, 0.05); }
  update(rpm: number, throttle: number, speed: number, slip: number, rough: number) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime, f = (rpm / 60) * 1.5; // V6 half-order fundamental
    [f, f * 2.01, f * 3, f * 0.5].forEach((q, i) => this.osc[i].frequency.setTargetAtTime(q, t, 0.015));
    this.tone.frequency.setTargetAtTime(500 + rpm * 0.12 + throttle * 2600, t, 0.04);
    this.engine.gain.setTargetAtTime(0.16 + throttle * 0.24, t, 0.04);
    this.wind.gain.setTargetAtTime((speed / 90) ** 2 * 0.55, t, 0.1);
    this.squeal.gain.setTargetAtTime(Math.max(0, Math.min(1, (slip - 0.95) * 1.6)) * 0.35 * Math.min(1, speed / 15), t, 0.05);
    this.rumble.gain.setTargetAtTime(rough * Math.min(1, speed / 25) * 1.1, t, 0.03);
  }
}
