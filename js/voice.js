// Each window hums one note, chosen by its ink. Alone it is a single tone;
// open more windows and the room fills with a chord. Off until asked for.

export class Voice {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.freq = 146.83;
    this.partners = 0;
  }

  _build() {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const master = ctx.createGain();
    master.gain.value = 0;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 760;
    filter.Q.value = 0.4;
    filter.connect(master).connect(ctx.destination);

    const swell = ctx.createGain();
    swell.gain.value = 1;
    swell.connect(filter);
    const lfo = ctx.createOscillator();
    const lfoDepth = ctx.createGain();
    lfo.frequency.value = 0.07;
    lfoDepth.gain.value = 0.28;
    lfo.connect(lfoDepth).connect(swell.gain);
    lfo.start();

    const partial = (type, ratio, level, detune = 0) => {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = type;
      osc.frequency.value = this.freq * ratio;
      osc.detune.value = detune;
      g.gain.value = level;
      osc.connect(g).connect(swell);
      osc.start();
      return { osc, ratio };
    };
    this.partials = [
      partial('sine', 1, 0.6),
      partial('triangle', 1, 0.22, 5),
      partial('sine', 2, 0.1, -3),
      partial('sine', 0.5, 0.18),
    ];
    this.ctx = ctx;
    this.master = master;
    this.filter = filter;
  }

  _level() {
    return this.partners > 0 ? 0.05 : 0.03;
  }

  async setEnabled(on) {
    this.enabled = on;
    if (on && !this.ctx) this._build();
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (on) {
      await this.ctx.resume();
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(this._level(), now, 0.6);
    } else {
      this.master.gain.cancelScheduledValues(now);
      this.master.gain.setTargetAtTime(0, now, 0.15);
    }
  }

  setNote(freq) {
    this.freq = freq;
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    for (const p of this.partials) p.osc.frequency.setTargetAtTime(freq * p.ratio, now, 0.4);
  }

  setPartners(n) {
    const grew = n > this.partners;
    this.partners = n;
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(this._level(), now, 0.8);
    this.filter.frequency.setTargetAtTime(760 + Math.min(n, 4) * 260, now, 0.8);
    if (grew) this.chime();
  }

  chime() {
    if (!this.ctx || !this.enabled) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.value = this.freq * 4;
    g.gain.setValueAtTime(0, now);
    g.gain.linearRampToValueAtTime(0.05, now + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 1.8);
    osc.connect(g).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 1.9);
  }

  suspend() {
    if (this.ctx && this.ctx.state === 'running') this.ctx.suspend();
  }

  resume() {
    if (this.ctx && this.enabled) this.ctx.resume();
  }
}
