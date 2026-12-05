// all sounds are synthesised with WebAudio, no audio files needed
export class Sfx {
  constructor() { this.ctx = null; this.muted = false; this.recent = 0; this.voices = 0; this.screamLevel = 0.75; }

  // ctx can be passed in (e.g. an OfflineAudioContext) for testing levels
  init(ctx) {
    if (this.ctx) { this.ctx.resume?.(); return; }
    ctx = this.ctx = ctx || new (window.AudioContext || window.webkitAudioContext)();
    this.master = ctx.createGain(); this.master.gain.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp); comp.connect(ctx.destination);

    const len = ctx.sampleRate * 2;
    this.noise = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = this.noise.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;

    // engine hum with a slow alien wobble
    this.eng = ctx.createOscillator(); this.eng.type = 'sawtooth'; this.eng.frequency.value = 52;
    const eng2 = ctx.createOscillator(); eng2.type = 'sine'; eng2.frequency.value = 104;
    const wob = ctx.createOscillator(); wob.frequency.value = 0.35;
    const wobG = ctx.createGain(); wobG.gain.value = 7;
    wob.connect(wobG); wobG.connect(eng2.frequency);
    const ef = ctx.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 220;
    this.engGain = ctx.createGain(); this.engGain.gain.value = 0.06;
    this.eng.connect(ef); eng2.connect(ef); ef.connect(this.engGain); this.engGain.connect(this.master);
    [this.eng, eng2, wob].forEach(o => o.start());

    // laser: detuned saw/square through a wobbling resonant filter
    const l1 = ctx.createOscillator(); l1.type = 'sawtooth'; l1.frequency.value = 180;
    const l2 = ctx.createOscillator(); l2.type = 'square'; l2.frequency.value = 363;
    const lf = ctx.createBiquadFilter(); lf.type = 'lowpass'; lf.frequency.value = 1800; lf.Q.value = 9;
    const lfo = ctx.createOscillator(); lfo.frequency.value = 22;
    const lfoG = ctx.createGain(); lfoG.gain.value = 900;
    lfo.connect(lfoG); lfoG.connect(lf.frequency);
    this.laserGain = ctx.createGain(); this.laserGain.gain.value = 0;
    l1.connect(lf); l2.connect(lf); lf.connect(this.laserGain); this.laserGain.connect(this.master);
    [l1, l2, lfo].forEach(o => o.start());
  }

  get now() { return this.ctx.currentTime; }

  laser(on) {
    if (!this.ctx) return;
    this.laserGain.gain.setTargetAtTime(on ? 0.08 : 0, this.now, on ? 0.02 : 0.06);
  }

  engine(speed) {
    if (!this.ctx) return;
    this.eng.frequency.setTargetAtTime(50 + speed * 0.3, this.now, 0.2);
  }

  noiseBurst({ dur, f0, f1, gain, type = 'lowpass', q = 1 }) {
    const ctx = this.ctx, t = this.now;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    src.playbackRate.value = 0.7 + Math.random() * 0.5;
    const f = ctx.createBiquadFilter(); f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(f); f.connect(g); g.connect(this.master);
    src.start(t); src.stop(t + dur + 0.05);
  }

  tone({ type = 'sine', f0, f1, dur, gain, delay = 0 }) {
    const ctx = this.ctx, t = this.now + delay;
    const o = ctx.createOscillator(); o.type = type;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(this.master);
    o.start(t); o.stop(t + dur + 0.05);
  }

  explosion(size = 1, dist = 0) {
    if (!this.ctx) return;
    // don't stack dozens of booms in the same instant
    if (this.now - this.recent < 0.06) return;
    this.recent = this.now;
    const att = 1 / (1 + dist / 250);
    this.noiseBurst({ dur: 0.7 + size * 0.5, f0: 1400, f1: 40, gain: Math.min(0.9, 0.3 * size) * att });
    this.tone({ f0: 90, f1: 28, dur: 0.6 + size * 0.3, gain: Math.min(0.8, 0.35 * size) * att });
  }

  // a synthesised human scream: sawtooth voice through vowel formants, pitch leaps up and wavers
  scream({ dist = 0, pan = 0, short = false, delay = 0 } = {}) {
    if (!this.ctx || this.voices >= 7) return;
    const att = 1 / (1 + Math.max(0, dist - 80) / 140);
    if (att < 0.12) return;
    const ctx = this.ctx, t = this.now + delay;
    const high = Math.random() < 0.55;
    const f = high ? 620 + Math.random() * 320 : 290 + Math.random() * 150;
    const dur = short ? 0.2 + Math.random() * 0.15 : 0.7 + Math.random() * 0.9;

    const o = ctx.createOscillator(); o.type = 'sawtooth';
    const fr = o.frequency;
    fr.setValueAtTime(f * 0.75, t);
    fr.exponentialRampToValueAtTime(f * 1.2, t + Math.min(0.12, dur * 0.3));
    fr.exponentialRampToValueAtTime(f * 1.05, t + dur * 0.8);
    fr.exponentialRampToValueAtTime(f * (short ? 1.1 : 0.7), t + dur);
    const vib = ctx.createOscillator(); vib.frequency.value = 5 + Math.random() * 3;
    const vg = ctx.createGain(); vg.gain.value = f * 0.035;
    vib.connect(vg); vg.connect(fr);

    const env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(1, t + 0.04);
    env.gain.setValueAtTime(1, t + dur * (short ? 0.85 : 0.7));
    env.gain.exponentialRampToValueAtTime(0.0001, t + dur + (short ? 0.02 : 0.15));

    // vowel: "aah" or "eee", shifted up a little for higher voices
    const vowel = Math.random() < 0.6 ? [[800, 1], [1250, 0.55], [2650, 0.25]] : [[380, 0.8], [2300, 0.6], [3000, 0.3]];
    const shift = high ? 1.15 : 1;
    for (const [ff, g] of vowel) {
      const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = ff * shift; bp.Q.value = 6;
      const gg = ctx.createGain(); gg.gain.value = g;
      o.connect(bp); bp.connect(gg); gg.connect(env);
    }
    // breathy rasp
    const n = ctx.createBufferSource(); n.buffer = this.noise;
    const nb = ctx.createBiquadFilter(); nb.type = 'bandpass'; nb.frequency.value = 2400; nb.Q.value = 1;
    const ng = ctx.createGain(); ng.gain.value = 0.12;
    n.connect(nb); nb.connect(ng); ng.connect(env);

    const out = ctx.createGain(); out.gain.value = this.screamLevel * att;
    const p = ctx.createStereoPanner(); p.pan.value = Math.max(-0.9, Math.min(0.9, pan));
    env.connect(out); out.connect(p); p.connect(this.master);

    const end = t + dur + 0.25;
    o.start(t); vib.start(t); n.start(t, Math.random() * 1.5);
    o.stop(end); vib.stop(end); n.stop(end);
    this.voices++;
    o.onended = () => { this.voices--; };
  }

  bomb() { if (this.ctx) { this.tone({ f0: 900, f1: 120, dur: 0.4, gain: 0.18 }); this.tone({ type: 'triangle', f0: 450, f1: 80, dur: 0.45, gain: 0.1 }); } }
  hit() { if (this.ctx) { this.noiseBurst({ dur: 0.25, f0: 3000, f1: 600, gain: 0.35, type: 'highpass' }); this.tone({ type: 'square', f0: 140, f1: 60, dur: 0.2, gain: 0.08 }); } }
  shot(dist) { if (this.ctx) this.tone({ type: 'square', f0: 700, f1: 250, dur: 0.07, gain: 0.05 / (1 + dist / 200) }); }
  missile(dist) { if (this.ctx) this.noiseBurst({ dur: 0.6, f0: 2500, f1: 500, gain: 0.15 / (1 + dist / 300), type: 'bandpass', q: 2 }); }
  alarm() {
    if (!this.ctx) return;
    for (let i = 0; i < 3; i++) {
      this.tone({ type: 'square', f0: 620, f1: 600, dur: 0.22, gain: 0.06, delay: i * 0.5 });
      this.tone({ type: 'square', f0: 460, f1: 450, dur: 0.22, gain: 0.06, delay: i * 0.5 + 0.25 });
    }
  }
  fanfare() {
    if (!this.ctx) return;
    [392, 523, 659, 784].forEach((f, i) => this.tone({ type: 'sawtooth', f0: f, f1: f * 1.01, dur: 0.35, gain: 0.05, delay: i * 0.12 }));
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.ctx) this.master.gain.setTargetAtTime(this.muted ? 0 : 0.5, this.now, 0.05);
    return this.muted;
  }
}
