// Synthesised engine sound (Web Audio). Two detuned oscillators at the firing frequency,
// a little noise for texture, through a low-pass filter that opens with load and rpm.
// iOS only allows audio after a user gesture: call unlock() from a pointer or click handler.

export class EngineSound {
  constructor() { this.ctx = null; }

  unlock() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = (this.ctx = new AC());
      this.master = ctx.createGain();
      this.master.gain.value = 0;
      this.master.connect(ctx.destination);
      this.filter = ctx.createBiquadFilter();
      this.filter.type = 'lowpass';
      this.filter.Q.value = 3;
      this.filter.connect(this.master);

      const voice = (type, level) => {
        const o = ctx.createOscillator(), g = ctx.createGain();
        o.type = type; g.gain.value = level;
        o.connect(g).connect(this.filter); o.start();
        return o;
      };
      this.main = voice('sawtooth', 0.55);
      this.sub = voice('square', 0.25);       // half frequency: the low "rumble"
      this.harm = voice('sawtooth', 0.12);    // slightly detuned: beating gives a rough idle

      const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      const noise = ctx.createBufferSource(), band = ctx.createBiquadFilter(), ng = ctx.createGain();
      noise.buffer = buf; noise.loop = true;
      band.type = 'bandpass'; band.frequency.value = 900; band.Q.value = 0.8;
      ng.gain.value = 0.08;
      noise.connect(band).connect(ng).connect(this.filter); noise.start();
    }
    if (this.ctx.state !== 'running') this.ctx.resume();
  }

  // rpm 0..1, load 0..1 (gas). limiter: rev limiter is hit. active: false = fade out.
  update({ rpm, load, limiter, active }) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    let r = Math.max(0.12, Math.min(1, rpm));                     // never below idle
    if (limiter) r = Math.floor(t * 16) % 2 ? 0.94 : 1;           // fuel cut: stutter
    const f = 30 + r * 190;                                       // firing frequency, Hz
    this.main.frequency.setTargetAtTime(f, t, 0.03);
    this.sub.frequency.setTargetAtTime(f / 2, t, 0.03);
    this.harm.frequency.setTargetAtTime(f * 1.012, t, 0.03);
    this.filter.frequency.setTargetAtTime(220 + load * 1600 + r * 1100, t, 0.05);
    const vol = active ? 0.05 + 0.11 * load + 0.06 * r : 0;
    this.master.gain.setTargetAtTime(vol, t, active ? 0.06 : 0.15);
  }
}
