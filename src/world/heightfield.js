// The slope as a pure function h(x, z). Physics, terrain meshes, obstacle placement
// and the camera all sample this same function, so they always agree.
//
// Coordinates: y is up, the fall line runs toward -z. d = -z is "distance downhill".

import { WORLD } from '../config.js';
import { TAU, smoothstep } from '../core/math.js';
import { hash3, mulberry32, valueNoise } from '../core/rng.js';

const KC = WORLD.kickerCell;
const RC = WORLD.rollerCell;
const DROP = 3; // m: kicker backside drop
const LANE = 70; // m after the lip kept free of props (the landing lane)
const CACHE = 16; // direct-mapped feature cache (fixed size: no memory growth)
const NONE = -0x80000000;

export class Heightfield {
  constructor(seed = 1) {
    // Kicker params, cached per cell index
    this.kKey = new Int32Array(CACHE);
    this.kOn = new Uint8Array(CACHE);
    this.kD0 = new Float64Array(CACHE);
    this.kU = new Float32Array(CACHE);
    this.kLen = new Float32Array(CACHE);
    this.kH = new Float32Array(CACHE);
    this.kHW = new Float32Array(CACHE);
    // Roller params
    this.rKey = new Int32Array(CACHE);
    this.rOn = new Uint8Array(CACHE);
    this.rD0 = new Float64Array(CACHE);
    this.rLen = new Float32Array(CACHE);
    this.rA = new Float32Array(CACHE);
    this.rLam = new Float32Array(CACHE);

    /** Side output of height(): how much of the last sample was kicker (0..1). Used for colouring. */
    this.kickerWeight = 0;
    this.setSeed(seed);
  }

  setSeed(seed) {
    this.seed = seed >>> 0;
    const r = mulberry32(this.seed ^ 0x9e3779b9);
    this.p1 = r() * TAU;
    this.p2 = r() * TAU;
    this.p3 = r() * TAU;
    this.kKey.fill(NONE);
    this.rKey.fill(NONE);
  }

  /** x of the corridor centre at distance d. Fades in so every run starts straight. */
  centerX(d) {
    const fade = smoothstep(0, 220, d);
    return fade * (WORLD.meander1 * Math.sin(d / 240 + this.p1) + WORLD.meander2 * Math.sin(d / 93 + this.p2));
  }

  /** Half-pipe cross-section: gentle bowl, steeper walls, flattening to a ridge far out. */
  gully(u) {
    const a = Math.abs(u);
    const ac = 75 * Math.tanh(a / 75);
    const t = ac - 28;
    const wall = t > 0 ? (t * t) / (t + 8) : 0;
    return 0.0045 * ac * ac + 0.55 * wall; // upper walls get steep enough for rock bands
  }

  height(x, z) {
    const d = -z;
    const u = x - this.centerX(d);
    let h = -WORLD.slope * d;
    h += 3.5 * Math.sin(d / 160 + this.p3) + 1.6 * Math.sin(d / 61 + this.p1); // long rolls
    h += this.gully(u);
    h += 0.9 * valueNoise(this.seed, x / 30, d / 30) + 0.16 * valueNoise(this.seed + 101, x / 9, d / 9);
    h += this.features(u, d);
    return h;
  }

  /** dh/dx and dh/dz by central differences. */
  gradient(x, z, out) {
    const e = 0.05;
    out.x = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e);
    out.z = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
    return out;
  }

  normal(x, z, out) {
    const e = 0.05;
    const gx = (this.height(x + e, z) - this.height(x - e, z)) / (2 * e);
    const gz = (this.height(x, z + e) - this.height(x, z - e)) / (2 * e);
    return out.set(-gx, 1, -gz).normalize();
  }

  // --- features -----------------------------------------------------------

  _kicker(k) {
    const i = k & (CACHE - 1);
    if (this.kKey[i] !== k) {
      const s = this.seed;
      this.kKey[i] = k;
      this.kOn[i] = k >= 1 && hash3(s, k, 11) < WORLD.kickerChance ? 1 : 0;
      const len = 8 + hash3(s, k, 14) * 4;
      this.kLen[i] = len;
      this.kD0[i] = k * KC + 30 + hash3(s, k, 12) * (KC - 30 - len - LANE - 4);
      this.kU[i] = (hash3(s, k, 13) - 0.5) * 2 * WORLD.kickerSpread;
      // Lip angle relative to the slope: ~7..18 deg. Keeps airs floaty (< 2 s) and
      // landings soft even at top speed: impact ~= sqrt((v sin lipAngle)^2 + 2 g H),
      // which drives the landing compression (see scripts/sim.mjs).
      const lipSlope = 0.12 + hash3(s, k, 15) * 0.2;
      this.kH[i] = (lipSlope * len) / 2;
      this.kHW[i] = 3.5 + hash3(s, k, 16) * 2.5;
    }
    return i;
  }

  _roller(k) {
    const i = k & (CACHE - 1);
    if (this.rKey[i] !== k) {
      const s = this.seed;
      this.rKey[i] = k;
      this.rOn[i] = k >= 1 && hash3(s, k, 21) < WORLD.rollerChance ? 1 : 0;
      const len = 50 + hash3(s, k, 22) * 30;
      this.rLen[i] = len;
      this.rD0[i] = k * RC + hash3(s, k, 23) * (RC - len);
      this.rA[i] = 0.45 + hash3(s, k, 24) * 0.35;
      this.rLam[i] = 20 + hash3(s, k, 25) * 8;
    }
    return i;
  }

  features(u, d) {
    let h = 0;
    this.kickerWeight = 0;

    // Kickers: a concave ramp up to a lip, then a short drop back to the slope.
    // The profile returns to exactly 0, so there is no step at cell boundaries.
    const k = Math.floor(d / KC);
    const i = this._kicker(k);
    if (this.kOn[i]) {
      const t = d - this.kD0[i];
      const len = this.kLen[i];
      if (t >= 0 && t <= len + DROP) {
        const lat = Math.abs(u - this.kU[i]);
        const hw = this.kHW[i];
        if (lat < hw) {
          const side = 1 - smoothstep(hw - 1.8, hw, lat);
          const q = t / len;
          const prof = t <= len ? q * q : 1 - smoothstep(len, len + DROP, t);
          const w = prof * side;
          h += this.kH[i] * w;
          this.kickerWeight = w;
        }
      }
    }

    // Rollers: a short section of sine waves across the corridor. Pop you at speed.
    const r = Math.floor(d / RC);
    const j = this._roller(r);
    if (this.rOn[j]) {
      const t = d - this.rD0[j];
      const len = this.rLen[j];
      if (t >= 0 && t <= len) {
        const env = Math.sin((Math.PI * t) / len);
        h += this.rA[j] * Math.sin((TAU * t) / this.rLam[j]) * env * (1 - smoothstep(24, 40, Math.abs(u)));
      }
    }
    return h;
  }

  /** True where props must not spawn: on/around kickers and in their landing lane. */
  isKeepClear(x, d, margin = 4) {
    const k = Math.floor(d / KC);
    const i = this._kicker(k);
    if (!this.kOn[i]) return false;
    const t = d - this.kD0[i];
    const len = this.kLen[i];
    if (t < -margin - 20 || t > len + LANE + margin) return false;
    const u = x - this.centerX(d);
    if (Math.abs(u - this.kU[i]) < this.kHW[i] + margin) return true; // the run-in, kicker and landing line
    return false;
  }

  /** Lip of the kicker in cell k (for the cyan edge trim), or null. */
  kickerLip(k, out) {
    const i = this._kicker(k);
    if (!this.kOn[i]) return null;
    const d = this.kD0[i] + this.kLen[i];
    out.x = this.centerX(d) + this.kU[i];
    out.z = -d;
    out.halfWidth = this.kHW[i] - 1.2;
    return out;
  }

  /** Next kicker ahead of d (for the autopilot in scripts/sim.mjs and future UI hints). */
  nextKicker(d, out) {
    for (let k = Math.floor(d / KC); k < Math.floor(d / KC) + 3; k++) {
      const i = this._kicker(k);
      if (this.kOn[i] && this.kD0[i] + this.kLen[i] > d) {
        out.d0 = this.kD0[i];
        out.len = this.kLen[i];
        out.x = this.centerX(this.kD0[i] + this.kLen[i]) + this.kU[i];
        out.h = this.kH[i];
        return out;
      }
    }
    return null;
  }
}
