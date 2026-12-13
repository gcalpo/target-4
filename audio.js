// audio.js — synthesized sound effects via Web Audio (no asset files).
// All sounds are built from oscillators and filtered noise buffers, so the
// game stays a single self-contained bundle.

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.master = null;
  }

  // Public gesture hook (splash screen): create/resume the context up front
  // so the first in-game sound is never clipped by a suspended context.
  unlock() {
    this._ensure();
  }

  // Lazily create/resume the AudioContext (browsers require a user gesture).
  _ensure() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(this.ctx.destination);
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }

  _noiseBuffer(ctx, dur) {
    const buf = ctx.createBuffer(
      1,
      Math.max(1, Math.ceil(ctx.sampleRate * dur)),
      ctx.sampleRate
    );
    const d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // Pitched sub "thump": a low tone that drops fast in pitch and decays.
  _sub(ctx, t0, freq, dur, vol) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t0);
    o.frequency.exponentialRampToValueAtTime(Math.max(28, freq * 0.3), t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g);
    g.connect(this.master);
    o.start(t0);
    o.stop(t0 + dur + 0.05);
  }

  // Filtered noise burst with a downward cutoff sweep (whoosh/boom body).
  _noiseBurst(ctx, t0, dur, vol, startHz, endHz, q = 0.8) {
    const src = ctx.createBufferSource();
    src.buffer = this._noiseBuffer(ctx, dur + 0.1);
    const f = ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.Q.value = q;
    f.frequency.setValueAtTime(startHz, t0);
    f.frequency.exponentialRampToValueAtTime(Math.max(40, endHz), t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.015);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    src.connect(f);
    f.connect(g);
    g.connect(this.master);
    src.start(t0);
    src.stop(t0 + dur + 0.1);
  }

  // Cannon firing: bright crack + sub boom + low whoosh body.
  fire() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    this._noiseBurst(ctx, t, 0.18, 0.5, 4200, 320, 0.7);
    this._sub(ctx, t, 130, 0.35, 0.55);
    this._noiseBurst(ctx, t + 0.01, 0.45, 0.35, 700, 90);
  }

  // Impact/landing explosion. big = direct hit: the loudest, longest boom
  // in the game, layered sub + blast + debris roll + deep tail rumble.
  explosion(big = false) {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    if (big) {
      this._sub(ctx, t, 75, 1.1, 0.9); // subsonic heave, deeper and longer
      this._noiseBurst(ctx, t, 1.2, 0.85, 1000, 60); // main blast
      this._noiseBurst(ctx, t + 0.1, 1.6, 0.45, 350, 55); // debris roll
      this._noiseBurst(ctx, t + 0.2, 1.9, 0.35, 240, 40); // tail rumble
      return;
    }
    // Splash-radius blast (unchanged).
    this._sub(ctx, t, 120, 0.45, 0.385);
    this._noiseBurst(ctx, t, 0.5, 0.33, 700, 70);
  }

  // A shell's in-flight whistle: a live voice whose pitch tracks the
  // projectile's altitude relative to where it was fired. Climbing above the
  // muzzle raises the whistle; sinking below it drops the pitch (one octave
  // across ±700 world units). Returns a handle with setAltitude(dy)/stop(),
  // or null when audio is unavailable.
  bulletFlight() {
    const ctx = this._ensure();
    if (!ctx) return null;
    const t = ctx.currentTime;

    // Whistle tone.
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    const oscGain = ctx.createGain();
    oscGain.gain.value = 0.5;

    // Air-rush layer: looped noise through a bandpass that tracks the tone.
    const noise = ctx.createBufferSource();
    noise.buffer = this._noiseBuffer(ctx, 2);
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.Q.value = 1.2;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.4;

    const out = ctx.createGain();
    out.gain.setValueAtTime(0.0001, t);
    out.gain.exponentialRampToValueAtTime(0.16, t + 0.08); // swell in quickly

    osc.connect(oscGain).connect(out);
    noise.connect(band).connect(noiseGain).connect(out);
    out.connect(this.master);

    const setPitch = (hz, when) => {
      osc.frequency.setTargetAtTime(hz, when, 0.03);
      band.frequency.setTargetAtTime(hz * 2.5, when, 0.03);
    };
    setPitch(240, t);

    osc.start(t);
    noise.start(t);
    let stopped = false;

    return {
      // dy = projectile altitude minus launch altitude, in world units.
      setAltitude(dy) {
        if (stopped) return;
        const n = Math.max(-1, Math.min(1, dy / 700)); // ±1 octave
        setPitch(240 * Math.pow(2, n), ctx.currentTime);
      },
      stop() {
        if (stopped) return;
        stopped = true;
        const now = ctx.currentTime;
        out.gain.cancelScheduledValues(now);
        out.gain.setTargetAtTime(0.0001, now, 0.05); // quick, click-free tail
        osc.stop(now + 0.3);
        noise.stop(now + 0.3);
      },
    };
  }

  // Ground impact for landings (misses): a heavy, loud boom with a long
  // rumbling tail so every shell hitting the dirt gets heard.
  impact() {
    const ctx = this._ensure();
    if (!ctx) return;
    const t = ctx.currentTime;
    this._sub(ctx, t, 80, 0.45, 0.5); // deep thump, ~2× the old volume
    this._noiseBurst(ctx, t, 0.55, 0.42, 380, 70); // longer blast body
    this._noiseBurst(ctx, t + 0.08, 0.9, 0.25, 300, 55); // rolling tail
  }
}
