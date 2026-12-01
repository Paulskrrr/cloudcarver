// Sound effects are procedural (Web Audio, no assets): calm, soft, toy-like. The one
// asset is the music track, streamed from an <audio> element (a 3.5 min song decoded into
// a buffer would be ~80 MB of floats on a phone) and routed through its own gain, so the
// "Sound" and "Music" settings are independent.
import musicUrl from './music/cloudcarver.m4a?url';

// Looping layers (wind, carve hiss, nitro roar) are noise buffers through filters, created
// once and steered every frame with smoothed gains. One-shots (pop, thump, chimes...) build
// a few short-lived nodes. The AudioContext is made on the first user gesture (browsers and
// iOS block audio before that). Without Web Audio every method quietly does nothing.
const MASTER = 0.55;
// Music: the track is mastered at about -14 LUFS; 0.3 (-10.5 dB) sits it under the
// effects. It fades in over ~1 s. The song fades in and out itself, so a plain
// element loop needs no crossfade.
const MUSIC = { gain: 0.3, fadeIn: 0.4, fadeOut: 0.12 };
const SMOOTH = 0.08; // s, time constant for continuous parameters
// Flying: no periodic flutter (a steady 7 Hz amplitude wobble read as a helicopter).
// Instead slow, irregular gusts (two incommensurate slow sines) nudge the level and the
// brightness, and a soft high "rush" band fills in while airborne.
// top*: extra level and brightness toward the top end (ps.rush), where speedFrac no
// longer grows.
const WIND = { gain: 0.16, airBoost: 1.5, wingBoost: 1.8, lowHz: 260, highHz: 1500, gust: 0.14, rushGain: 0.05, rushHz: 2600, topBoost: 0.25, topHz: 900, topRushHz: 900 };
const NOISE_SECONDS = 8; // long loops, crossfaded seamlessly: no audible repeat or click
const CARVE = { gain: 0.14, lowHz: 1400, highHz: 3200 };
const NITRO = { gain: 0.2, hz: 700 };
const BUMP_COOLDOWN = 0.15; // s
const CHIME_NOTES = [523.25, 659.25, 783.99, 1046.5, 1318.5]; // C major pentatonic-ish
const FULL_ARPEGGIO = [523.25, 659.25, 783.99, 1046.5, 1318.5];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const num = (v, d = 0) => (Number.isFinite(v) ? v : d);

export class GameAudio {
  constructor() {
    this.ctx = null;
    this.enabled = true; // the "Sound" setting
    this.musicOn = true; // the "Music" setting
    this.musicEl = null;
    this.musicPause = 0; // pending pause-after-fade timer
    this.hidden = false; // page hidden
    this.bumpCool = 0;
    this.lastNitro = 0;
    this.supported = typeof window !== 'undefined' && !!(window.AudioContext || window.webkitAudioContext);
    if (!this.supported) return;

    this.onGesture = () => this.unlock();
    this.onVisibility = () => {
      this.hidden = document.hidden;
      this.applyMaster();
      this.applyMusic();
      if (!this.ctx) return;
      try {
        if (this.hidden) this.ctx.suspend?.();
        else if (this.enabled || this.musicOn) this.ctx.resume?.();
      } catch {
        /* ignore */
      }
    };
    window.addEventListener('pointerdown', this.onGesture, true);
    window.addEventListener('keydown', this.onGesture, true);
    document.addEventListener('visibilitychange', this.onVisibility);
  }

  /** Create (first call) or resume the context. Safe to call repeatedly. */
  unlock() {
    if (!this.supported) return;
    try {
      if (!this.ctx) this.build();
      if (this.ctx && this.ctx.state !== 'running' && (this.enabled || this.musicOn) && !this.hidden) this.ctx.resume();
      // iOS only lets media start inside a gesture: if an earlier play() was refused
      // (e.g. coming back from the background), this tap retries it.
      if (this.musicEl?.paused) this.applyMusic();
    } catch {
      this.supported = false;
    }
  }

  setEnabled(on) {
    this.enabled = !!on;
    this.applyMaster();
    if (!this.ctx) return;
    try {
      if (this.enabled && !this.hidden) this.ctx.resume?.();
    } catch {
      /* ignore */
    }
  }

  setMusic(on) {
    this.musicOn = !!on;
    if (!this.ctx) return;
    try {
      if (this.musicOn && !this.hidden) this.ctx.resume?.();
    } catch {
      /* ignore */
    }
    this.applyMusic();
  }

  /** Fade the music to where the settings and page visibility say; play / pause the element. */
  applyMusic() {
    if (!this.musicEl) return;
    const on = this.musicOn && !this.hidden;
    clearTimeout(this.musicPause);
    try {
      this.musicGain.gain.setTargetAtTime(on ? MUSIC.gain : 0, this.ctx.currentTime, on ? MUSIC.fadeIn : MUSIC.fadeOut);
      if (on) this.musicEl.play()?.catch?.(() => {}); // refused without a gesture: unlock() retries
      // Pause once the fade-out is done, so the song resumes where it left off.
      else this.musicPause = setTimeout(() => this.musicEl?.pause(), MUSIC.fadeOut * 5000);
    } catch {
      /* ignore */
    }
  }

  applyMaster() {
    if (!this.ctx) return;
    const on = this.enabled && !this.hidden;
    this.master.gain.setTargetAtTime(on ? MASTER : 0, this.ctx.currentTime, 0.05);
  }

  build() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    const ctx = (this.ctx = new Ctor());
    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);
    this.buildMusic(ctx);

    // Shared noise buffers (looped); each layer starts at a different offset. The last
    // 0.3 s crossfades into the first, so the loop seam neither clicks nor thumps.
    const len = Math.floor(ctx.sampleRate * NOISE_SECONDS);
    const fade = Math.floor(ctx.sampleRate * 0.3);
    const seamless = (d) => {
      let mean = 0;
      for (let i = 0; i < len; i++) mean += d[i];
      mean /= len;
      for (let i = 0; i < len; i++) d[i] -= mean; // no DC offset
      for (let i = 0; i < fade; i++) {
        const k = i / fade; // tail -> head
        const j = len - fade + i;
        d[j] = d[j] * Math.cos(k * Math.PI * 0.5) + d[i] * Math.sin(k * Math.PI * 0.5);
      }
    };
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let b = 0;
    for (let i = 0; i < len; i++) {
      // Brown-ish noise: soft and rumbly rather than hissy.
      b = (b + 0.04 * (Math.random() * 2 - 1)) / 1.04;
      d[i] = b * 6;
    }
    seamless(d);
    this.noise = buf;
    this.white = ctx.createBuffer(1, len, ctx.sampleRate);
    const w = this.white.getChannelData(0);
    for (let i = 0; i < len; i++) w[i] = Math.random() * 2 - 1;
    seamless(w);
    this.gustT = 0;

    const loop = (buffer, offset) => {
      const s = ctx.createBufferSource();
      s.buffer = buffer;
      s.loop = true;
      s.start(0, offset);
      return s;
    };

    // Wind: brown noise -> lowpass -> gain. Rush: white noise -> soft bandpass -> gain,
    // airborne only (the air streaming past the helmet).
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = WIND.lowHz;
    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0;
    loop(this.noise, 0).connect(this.windFilter).connect(this.windGain).connect(this.master);
    this.rushFilter = ctx.createBiquadFilter();
    this.rushFilter.type = 'bandpass';
    this.rushFilter.frequency.value = WIND.rushHz;
    this.rushFilter.Q.value = 0.4;
    this.rushGain = ctx.createGain();
    this.rushGain.gain.value = 0;
    loop(this.white, 3.3).connect(this.rushFilter).connect(this.rushGain).connect(this.master);

    // Carve: white noise -> bandpass -> gain.
    this.carveFilter = ctx.createBiquadFilter();
    this.carveFilter.type = 'bandpass';
    this.carveFilter.frequency.value = CARVE.lowHz;
    this.carveFilter.Q.value = 0.7;
    this.carveGain = ctx.createGain();
    this.carveGain.gain.value = 0;
    loop(this.white, 0.7).connect(this.carveFilter).connect(this.carveGain).connect(this.master);

    // Nitro roar: brown noise -> bandpass -> gain.
    this.nitroFilter = ctx.createBiquadFilter();
    this.nitroFilter.type = 'bandpass';
    this.nitroFilter.frequency.value = NITRO.hz;
    this.nitroFilter.Q.value = 0.5;
    this.nitroGain = ctx.createGain();
    this.nitroGain.gain.value = 0;
    loop(this.noise, 1.1).connect(this.nitroFilter).connect(this.nitroGain).connect(this.master);

    this.applyMaster();
    this.applyMusic();
  }

  buildMusic(ctx) {
    try {
      const el = new Audio();
      el.loop = true;
      el.preload = 'auto';
      el.setAttribute('playsinline', '');
      el.src = musicUrl;
      this.musicGain = ctx.createGain();
      this.musicGain.gain.value = 0;
      ctx.createMediaElementSource(el).connect(this.musicGain).connect(ctx.destination);
      this.musicEl = el;
    } catch {
      this.musicEl = null; // no music, effects still work
    }
  }

  /** Call once per frame after the player update. */
  update(dt, ps) {
    if (!this.ctx || !ps) return;
    try {
      this.step(clamp(num(dt, 0.016), 0, 0.25), ps);
    } catch {
      /* audio must never break the game */
    }
  }

  step(dt, ps) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const e = ps.events || {};
    const sf = clamp(num(ps.speedFrac), 0, 1.3);
    const airborne = !ps.grounded;
    const wing = clamp(num(ps.wing), 0, 1);
    const top = clamp(num(ps.rush), 0, 1);
    this.bumpCool = Math.max(0, this.bumpCool - dt);

    // Wind, with slow irregular gusts in the air (never a steady beat).
    this.gustT += dt;
    const g = this.gustT;
    const gust = airborne ? WIND.gust * (0.6 * Math.sin(g * 1.43) + 0.4 * Math.sin(g * 3.71 + 1.7)) : 0;
    const flying = 1 + (airborne ? WIND.airBoost - 1 : 0) + wing * (WIND.wingBoost - WIND.airBoost);
    const windAmt = sf * flying * (1 + WIND.topBoost * top);
    this.windGain.gain.setTargetAtTime(clamp(WIND.gain * (0.12 + windAmt * 0.9) * (1 + gust), 0, 0.5), t, 0.25);
    const bright = clamp(sf * 0.6 + (airborne ? 0.25 : 0) + wing * 0.3 + gust * 0.5, 0, 1);
    this.windFilter.frequency.setTargetAtTime(WIND.lowHz + (WIND.highHz - WIND.lowHz) * bright + WIND.topHz * top, t, 0.3);
    this.rushFilter.frequency.setTargetAtTime(WIND.rushHz + WIND.topRushHz * top, t, 0.3);
    // On the snow only the top end brings the high rush in.
    const rushAmt = airborne ? clamp(sf, 0, 1.2) * (1 + 0.5 * wing) * (1 + top) : top;
    this.rushGain.gain.setTargetAtTime(WIND.rushGain * rushAmt * (1 + gust), t, 0.3);

    // Carving hiss: only on snow, grows with speed and steering.
    const steer = Math.abs(num(ps.steer));
    const carve = ps.grounded ? clamp(sf, 0, 1) * (0.35 + 0.65 * clamp(steer, 0, 1)) : 0;
    this.carveGain.gain.setTargetAtTime(CARVE.gain * carve, t, 0.05);
    this.carveFilter.frequency.setTargetAtTime(CARVE.lowHz + (CARVE.highHz - CARVE.lowHz) * clamp(sf, 0, 1), t, SMOOTH);

    // Nitro roar fades with the burn.
    const burn = clamp(num(ps.nitroBurn), 0, 1);
    this.nitroGain.gain.setTargetAtTime(NITRO.gain * burn * (0.6 + 0.4 * burn), t, 0.1);
    this.nitroFilter.frequency.setTargetAtTime(NITRO.hz * (0.6 + 0.6 * burn), t, 0.1);

    // One-shots
    if (e.ollie) this.pop(t);
    if (e.trick) this.burst(t, 2600, 1.3, 0.16, 0.05, 0.02, 900, 'bandpass', 0.05); // the flick
    if (e.landed) this.thump(t, num(e.landImpact));
    if (e.bumped && this.bumpCool === 0) {
      this.knock(t);
      this.bumpCool = BUMP_COOLDOWN;
    }
    if (e.wingOpen) this.snap(t, true);
    if (e.wingClose) this.snap(t, false);
    if (e.nitroStart) this.whoosh(t);
    if (e.ring) this.ringHit(t);
    if (num(e.nitroGain) > 0) this.chime(t, num(ps.nitro) >= 0.999);
  }

  // ---- one-shot helpers -------------------------------------------------------------
  /** Sine/triangle blip with a pitch glide and a soft envelope. */
  tone(t, type, f0, f1, dur, peak, delay = 0) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    const s = t + delay;
    o.frequency.setValueAtTime(f0, s);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, s + dur);
    g.gain.setValueAtTime(0.0001, s);
    g.gain.linearRampToValueAtTime(peak, s + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    o.connect(g).connect(this.master);
    o.start(s);
    o.stop(s + dur + 0.05);
  }

  /** Filtered noise burst. */
  burst(t, hz, q, dur, peak, attack = 0.01, hzEnd = hz, type = 'bandpass', delay = 0) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.Q.value = q;
    const s = t + delay;
    f.frequency.setValueAtTime(hz, s);
    if (hzEnd !== hz) f.frequency.exponentialRampToValueAtTime(hzEnd, s + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, s);
    g.gain.linearRampToValueAtTime(peak, s + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, s + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(s, Math.random() * 1.5);
    src.stop(s + dur + 0.05);
  }

  pop(t) {
    this.tone(t, 'sine', 420, 190, 0.14, 0.22);
    this.burst(t, 1800, 1, 0.06, 0.06);
  }

  thump(t, impact) {
    const k = clamp(num(impact) / 14, 0, 1);
    if (impact < 0.5) return;
    this.tone(t, 'sine', 110 - 40 * k, 45, 0.16 + 0.22 * k, 0.12 + 0.35 * k);
    this.burst(t, 700 - 350 * k, 0.8, 0.1 + 0.18 * k, 0.05 + 0.14 * k, 0.005, 300);
  }

  knock(t) {
    this.tone(t, 'triangle', 190, 90, 0.11, 0.2);
    this.burst(t, 500, 1.2, 0.08, 0.08, 0.004);
  }

  snap(t, open) {
    if (open) {
      this.burst(t, 2200, 1.6, 0.09, 0.2, 0.004, 1200);
      this.burst(t, 900, 0.6, 0.35, 0.1, 0.12, 1800, 'bandpass', 0.05); // cloth fills with air
    } else {
      this.burst(t, 1600, 1.2, 0.12, 0.12, 0.01, 700);
    }
  }

  whoosh(t) {
    this.burst(t, 300, 0.7, 0.7, 0.22, 0.25, 1400);
    this.tone(t, 'sine', 140, 320, 0.4, 0.08);
  }

  /** Boost ring: a rising rush under a bright three-note sparkle. */
  ringHit(t) {
    this.burst(t, 500, 0.8, 0.45, 0.2, 0.05, 3200);
    this.tone(t, 'sine', 220, 660, 0.3, 0.1);
    const notes = [784, 1047, 1568];
    for (let i = 0; i < notes.length; i++) {
      this.tone(t, 'sine', notes[i], notes[i], 0.35, 0.1, 0.04 + i * 0.06);
      this.tone(t, 'triangle', notes[i] * 2, notes[i] * 2, 0.18, 0.025, 0.04 + i * 0.06);
    }
  }

  chime(t, full) {
    if (full) {
      for (let i = 0; i < FULL_ARPEGGIO.length; i++) {
        this.tone(t, 'sine', FULL_ARPEGGIO[i], FULL_ARPEGGIO[i], 0.5, 0.12, i * 0.07);
        this.tone(t, 'sine', FULL_ARPEGGIO[i] * 2, FULL_ARPEGGIO[i] * 2, 0.3, 0.03, i * 0.07);
      }
    } else {
      const n = CHIME_NOTES[Math.floor(Math.random() * 3)];
      this.tone(t, 'sine', n, n, 0.3, 0.1);
      this.tone(t, 'sine', n * 1.5, n * 1.5, 0.25, 0.04, 0.05);
    }
  }

  dispose() {
    if (!this.onGesture) return;
    window.removeEventListener('pointerdown', this.onGesture, true);
    window.removeEventListener('keydown', this.onGesture, true);
    document.removeEventListener('visibilitychange', this.onVisibility);
    clearTimeout(this.musicPause);
    try {
      this.musicEl?.pause();
      this.musicEl?.removeAttribute('src');
      this.musicEl = null;
      this.ctx?.close?.();
    } catch {
      /* ignore */
    }
    this.ctx = null;
  }
}
