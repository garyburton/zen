// Procedural WebAudio for Zen — no asset files.
export class ZenAudio {
  constructor() { this.ctx = null; this.mode = 0; this.paused = false; this.vol = 0.8; this.pingBudget = 0; this.rakeGain = null; this.rollGain = null; this.lastPad = 0; this.voices = 0; }

  start() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    this.ctx = ctx;
    this.master = ctx.createGain(); this.master.gain.value = this.vol;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -18; comp.ratio.value = 4; comp.attack.value = 0.01; comp.release.value = 0.25;
    this.master.connect(comp); comp.connect(ctx.destination);

    // noise buffer
    const nb = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const nd = nb.getChannelData(0);
    for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;
    this.noise = nb;

    // drone
    this.droneGain = ctx.createGain(); this.droneGain.gain.value = 0.10;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 240; lp.Q.value = 0.7;
    for (const f of [73.42, 110.0]) {
      const o = ctx.createOscillator(); o.type = 'triangle'; o.frequency.value = f;
      const g = ctx.createGain(); g.gain.value = 0.5;
      o.connect(g); g.connect(lp); o.start();
      const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07; const lg = ctx.createGain(); lg.gain.value = 0.08;
      lfo.connect(lg); lg.connect(g.gain); lfo.start();
    }
    lp.connect(this.droneGain); this.droneGain.connect(this.master);

    // air
    const air = ctx.createBufferSource(); air.buffer = nb; air.loop = true;
    const ab = ctx.createBiquadFilter(); ab.type = 'bandpass'; ab.frequency.value = 400; ab.Q.value = 0.5;
    const ag = ctx.createGain(); ag.gain.value = 0.04;
    air.connect(ab); ab.connect(ag); ag.connect(this.master); air.start();
    this.airGain = ag;

    // roll bed (ball mode)
    const roll = ctx.createBufferSource(); roll.buffer = nb; roll.loop = true;
    const rb = ctx.createBiquadFilter(); rb.type = 'bandpass'; rb.frequency.value = 700; rb.Q.value = 0.8;
    this.rollGain = ctx.createGain(); this.rollGain.gain.value = 0.0;
    roll.connect(rb); rb.connect(this.rollGain); this.rollGain.connect(this.master); roll.start();

    // rake bed (sand mode)
    const rk = ctx.createBufferSource(); rk.buffer = nb; rk.loop = true;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 120;
    const bp1 = ctx.createBiquadFilter(); bp1.type = 'bandpass'; bp1.frequency.value = 1800; bp1.Q.value = 0.7;
    const bp2 = ctx.createBiquadFilter(); bp2.type = 'bandpass'; bp2.frequency.value = 320; bp2.Q.value = 0.9;
    const gm1 = ctx.createGain(); gm1.gain.value = 0.5;
    const gm2 = ctx.createGain(); gm2.gain.value = 0.9;
    this.rakeGain = ctx.createGain(); this.rakeGain.gain.value = 0.0;
    rk.connect(hp); hp.connect(bp1); hp.connect(bp2); bp1.connect(gm1); bp2.connect(gm2);
    gm1.connect(this.rakeGain); gm2.connect(this.rakeGain); this.rakeGain.connect(this.master); rk.start();
    this.rakeLow = gm1;
    this.setMode(this.mode);
  }

  setMode(mode) {
    this.mode = mode;
    // the garden is left to its own sounds: no drone or room tone there
    if (!this.droneGain) return;
    const t = this.ctx.currentTime;
    this.droneGain.gain.setTargetAtTime(mode === 1 ? 0 : 0.1, t, 0.4);
    this.airGain.gain.setTargetAtTime(mode === 1 ? 0 : 0.04, t, 0.4);
  }

  // Trickling water: a random patter of little drops.
  water(level, pan) {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    if (!this.waterGain) {
      if (!level) return;
      this.waterGain = ctx.createGain(); this.waterGain.gain.value = 0;
      this.waterPan = ctx.createStereoPanner();
      this.waterGain.connect(this.waterPan); this.waterPan.connect(this.master);
      this.nextDrip = t;
    }
    this.waterGain.gain.setTargetAtTime(level, t, 0.15);
    this.waterPan.pan.setTargetAtTime(pan, t, 0.1);
    if (!level) { this.nextDrip = t; return; }
    if (this.nextDrip < t - 0.2) this.nextDrip = t;
    while (this.nextDrip < t + 0.1) {
      this.blip(this.waterGain, this.nextDrip, 480 + Math.random() ** 2 * 1300, 0.035 + Math.random() * 0.06, 0.03 + Math.random() * 0.05);
      this.nextDrip += 0.025 + Math.random() * 0.085;
    }
  }

  // Birds at dawn and dusk: now and then a short call from somewhere around the garden.
  birds(level) {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    if (level <= 0.02) { this.nextBird = 0; return; }
    if (!this.nextBird) this.nextBird = t + 0.2 + Math.random();
    if (t + 0.1 < this.nextBird) return;
    const start = Math.max(t, this.nextBird);
    // further birds are quieter and duller
    const far = Math.random();
    const out = ctx.createStereoPanner(); out.pan.value = Math.random() * 1.6 - 0.8;
    const air = ctx.createBiquadFilter(); air.type = 'lowpass'; air.frequency.value = 9000 - far * 5500;
    out.connect(air); air.connect(this.master);
    const loud = (0.055 - far * 0.032) * (0.5 + 0.5 * level);
    const base = 2200 + Math.random() * 1500;
    const kind = Math.floor(Math.random() * 3);
    if (kind === 0) {          // quick repeated chirps
      const n = 2 + Math.floor(Math.random() * 4);
      for (let i = 0; i < n; i++) this.chirp(out, start + i * 0.14, base * 1.35, base, loud, 0.07);
    } else if (kind === 1) {   // two clear whistled notes, the second lower
      this.chirp(out, start, base, base * 1.02, loud, 0.24);
      this.chirp(out, start + 0.32, base * 0.82, base * 0.8, loud * 0.8, 0.3);
    } else {                   // a short rising trill
      for (let i = 0; i < 9; i++) this.chirp(out, start + i * 0.055, base * (0.9 + i * 0.025), base * (1.12 + i * 0.025), loud * 0.7, 0.04);
    }
    this.nextBird = start + (1.2 + Math.random() * 3.5) / level;
  }

  chirp(out, t, from, to, level, len) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + len * 0.25); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + len + 0.02);
  }

  // one water bubble: a short sine that rises in pitch
  blip(out, t, freq, level, len) {
    const ctx = this.ctx;
    const o = ctx.createOscillator(); o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 1.7, t + len);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(level, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + len + 0.02);
  }

  burst(out, t, type, freq, q, level, len) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource(); src.buffer = this.noise;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq; f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(0.0001, t + len);
    src.connect(f); f.connect(g); g.connect(out); src.start(t, Math.random()); src.stop(t + len + 0.02);
  }

  panned(pan) {
    const p = this.ctx.createStereoPanner(); p.pan.value = pan; p.connect(this.master); return p;
  }

  // the tube empties into the basin
  splash(level, pan) {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime, out = this.panned(pan);
    this.burst(out, t, 'bandpass', 1300, 0.7, 0.09 * level, 0.7);
    for (let i = 0; i < 22; i++) this.blip(out, t + Math.random() * 0.6, 350 + Math.random() * 900, (0.02 + Math.random() * 0.03) * level, 0.05 + Math.random() * 0.06);
  }

  // hollow bamboo striking stone
  clack(level, pan) {
    const ctx = this.ctx; if (!ctx) return;
    const out = this.panned(pan);
    for (const [when, k] of [[0, 1], [0.17, 0.18]]) {
      const t = ctx.currentTime + when;
      this.burst(out, t, 'bandpass', 1900, 1.2, 0.5 * level * k, 0.025);
      for (const [f, a, d] of [[392, 0.34, 0.22], [604, 0.16, 0.14], [1130, 0.1, 0.07]]) {
        const o = ctx.createOscillator(); o.frequency.setValueAtTime(f * 1.04, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.03);
        const g = ctx.createGain();
        g.gain.setValueAtTime(a * level * k, t); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
        o.connect(g); g.connect(out); o.start(t); o.stop(t + d + 0.02);
      }
    }
  }

  rakeSet(down) {
    const ctx = this.ctx; if (!ctx) return;
    this.burst(this.master, ctx.currentTime, 'bandpass', down ? 900 : 1600, 0.8, down ? 0.1 : 0.05, down ? 0.16 : 0.1);
  }

  setVolume(v) { this.vol = v; if (this.ctx) this.master.gain.setTargetAtTime(this.paused ? v * 0.25 : v, this.ctx.currentTime, 0.1); }
  setPaused(p) { this.paused = p; if (this.ctx) this.master.gain.setTargetAtTime(p ? this.vol * 0.25 : this.vol, this.ctx.currentTime, 0.2); }

  ping(level, freq, pan) {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = freq;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.min(0.25, level), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.14);
    const p = ctx.createStereoPanner(); p.pan.value = pan;
    o.connect(g); g.connect(p); p.connect(this.master);
    o.start(t); o.stop(t + 0.18);
  }

  chime() {
    const ctx = this.ctx; if (!ctx) return;
    const t = ctx.currentTime;
    [587.33, 880.0, 1174.66].forEach((f, i) => {
      const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f;
      const o2 = ctx.createOscillator(); o2.type = 'sine'; o2.frequency.value = f * 2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + i * 0.12);
      g.gain.exponentialRampToValueAtTime(0.10, t + i * 0.12 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.12 + 1.8);
      const g2 = ctx.createGain(); g2.gain.value = 0.25;
      o.connect(g); o2.connect(g2); g2.connect(g); g.connect(this.master);
      o.start(t + i * 0.12); o2.start(t + i * 0.12); o.stop(t + i * 0.12 + 1.9); o2.stop(t + i * 0.12 + 1.9);
    });
  }

  padNote() {
    const ctx = this.ctx; if (!ctx) return;
    const scale = [146.83, 185.0, 220.0, 246.94, 329.63];
    const f = scale[Math.floor(Math.random() * scale.length)];
    const t = ctx.currentTime;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.03, t + 2.0);
    g.gain.linearRampToValueAtTime(0.0001, t + 7.0);
    const delay = ctx.createDelay(1.0); delay.delayTime.value = 0.42;
    const fb = ctx.createGain(); fb.gain.value = 0.35;
    const dlp = ctx.createBiquadFilter(); dlp.type = 'lowpass'; dlp.frequency.value = 1800;
    const dry = ctx.createGain(); dry.gain.value = 0.8; const wet = ctx.createGain(); wet.gain.value = 0.35;
    for (const [ff, ty, gg] of [[f, 'triangle', 0.6], [f * 2, 'sine', 0.2]]) {
      const o = ctx.createOscillator(); o.type = ty; o.frequency.value = ff;
      const og = ctx.createGain(); og.gain.value = gg;
      o.connect(og); og.connect(g); o.start(t); o.stop(t + 7.2);
    }
    g.connect(dry); dry.connect(this.master);
    g.connect(delay); delay.connect(dlp); dlp.connect(fb); fb.connect(delay); dlp.connect(wet); wet.connect(this.master);
  }

  // called each frame with the wasm audio pull
  update(a, dt) {
    const ctx = this.ctx; if (!ctx) return;
    const [impacts, energy, pourCount, picks, playerX, meanSpeed, rakeSpeed, rakeContact] = a;
    const t = ctx.currentTime;
    if (this.mode === 0) {
      if (impacts > 0.5) {
        const n = Math.min(3, Math.ceil(impacts));
        for (let i = 0; i < n; i++) this.ping(0.025 + Math.min(0.09, energy * 0.02), 180 + Math.random() * 240, (Math.random() - 0.5) * 0.7);
      }
      // a soft rising tick as each ball lands in your arms
      if (picks > 0 && t - (this.lastPick || 0) > 0.045) { this.lastPick = t; this.ping(0.035, 420 + Math.random() * 260, (Math.random() - 0.5) * 0.4); }
      const roll = Math.max(0, Math.min(1, (meanSpeed - 0.15) / 1.2));
      if (this.rollGain) this.rollGain.gain.setTargetAtTime(roll * 0.10, t, 0.24);
      if (this.rakeGain) this.rakeGain.gain.setTargetAtTime(0, t, 0.1);
    } else {
      if (this.rollGain) this.rollGain.gain.setTargetAtTime(0, t, 0.1);
      const rs = Math.max(0, Math.min(1, rakeSpeed / 0.9));
      if (this.rakeGain) this.rakeGain.gain.setTargetAtTime(rs * 0.11 * (rakeContact > 0.5 ? 0.55 : 1), t, 0.05);
    }
    if (this.mode === 0 && t - this.lastPad > 7 + Math.random() * 5) { this.lastPad = t; this.padNote(); }
  }
}
