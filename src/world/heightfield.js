// The slope as a pure function h(x, z). Physics, terrain meshes, obstacle placement
// and the camera all sample this same function, so they always agree.
//
// Coordinates: y is up, the fall line runs toward -z. d = -z is "distance downhill".
//
// The run is a seeded sequence of sections (WORLD.sectionLength each): cruise, steep,
// flat, open bowl, tight gully, cliff band. Each section also has a ground type
// (groomed, powder, moguls, rocky) and optional side ridges / wall spines. Neighbouring
// sections blend over WORLD.sectionBlend metres. The slope is integrated in closed form
// (with a memoised prefix sum over sections), so h stays a pure function of the seed.

import { WORLD } from '../config.js';
import { TAU, smoothstep } from '../core/math.js';
import { hash3, mulberry32, valueNoise } from '../core/rng.js';

const KC = WORLD.kickerCell;
const RC = WORLD.rollerCell;
const SC = WORLD.sectionLength;
const SB = WORLD.sectionBlend;
const DROP = 3; // m: kicker backside drop
const LANE = 70; // m after the lip kept free of props (the landing lane)
const CACHE = 16; // direct-mapped feature cache (fixed size: no memory growth)
const NONE = -0x80000000;
const BAND = 6; // m: height period of the rock-band terraces on the walls

// Per-section parameters (blended between neighbours).
const P_SLOPE = 0, P_WIDTH = 1, P_WALL = 2, P_MEANDER = 3, P_NOISE = 4, P_RIPPLE = 5;
const P_MOGUL = 6, P_ROCK = 7, P_SPINE = 8, P_RIDGE = 9, P_DRAG = 10, P_GRIP = 11, P_PROPS = 12;
const NP = 13;

const TYPE_NAMES = Object.keys(WORLD.sections);
const TYPES = TYPE_NAMES.map((n) => WORLD.sections[n]);
const T_CRUISE = TYPE_NAMES.indexOf('cruise');
const T_CLIFF = TYPE_NAMES.indexOf('cliff');
const T_FLAT = TYPE_NAMES.indexOf('flat');
const T_STEEP = TYPE_NAMES.indexOf('steep');
const T_BOWL = TYPE_NAMES.indexOf('bowl');
const T_GULLY = TYPE_NAMES.indexOf('gully');
const GROUND_NAMES = Object.keys(WORLD.grounds);
const GROUNDS = GROUND_NAMES.map((n) => WORLD.grounds[n]);
const G_GROOMED = GROUND_NAMES.indexOf('groomed');
const typeWeightSum = TYPES.reduce((a, t) => a + t.weight, 0);

// Slopes are quantised to 1/4096 so prefix sums are exact in float64: the base height
// is bit-identical however the memo walked to it.
const quant = (s) => Math.round(s * 4096) / 4096;
const S0 = quant(WORLD.slope);

// Cliff geometry (see WORLD.cliff* in config.js)
const CF = WORLD.cliffFaceLength;
const CA = 9.81 / (2 * WORLD.cliffDesignSpeed * WORLD.cliffDesignSpeed); // parabola: drop = CA x^2
const CX1 = WORLD.cliffLanding;
const CX2 = WORLD.cliffRunout;
const CE1 = 2 * CA * CX1; // extra gradient at the end of the parabola
const CLIFF_BEFORE = 30; // m before the lip where the cliff zone starts (props, kickers)
const CLIFF_AFTER = CX1 + CX2; // m after the lip where it ends
const CLIFF_DROP = quant(CA * CX1 * CX1 + (CE1 * CX2) / 2); // landing + run-out drop (plus the face)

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
    // Section params
    this.sKey = new Int32Array(CACHE);
    this.sType = new Uint8Array(CACHE);
    this.sGround = new Uint8Array(CACHE);
    this.sP = new Float64Array(CACHE * NP);
    this.sOff = new Float64Array(CACHE); // base drop from d = 0 to the section start
    this.sCliff = new Float64Array(CACHE); // lip distance, or -1
    this.sCliffH = new Float32Array(CACHE); // face height
    this.sCliffPh = new Float32Array(CACHE); // lip wobble phase

    /** Blended section params at the last sampled d (scratch, see _blend). */
    this.b = new Float64Array(NP);
    this.baseH = 0;
    this.wScale = 1;

    /** Side output of height(): how much of the last sample was kicker (0..1). Used for colouring. */
    this.kickerWeight = 0;
    /** Ground physics at the last groundAt(d): multipliers on drag and turn rate. */
    this.groundDrag = 1;
    this.groundGrip = 1;
    this.setSeed(seed);
  }

  setSeed(seed) {
    this.seed = seed >>> 0;
    const r = mulberry32(this.seed ^ 0x9e3779b9);
    this.p1 = r() * TAU;
    this.p2 = r() * TAU;
    this.p3 = r() * TAU;
    this.p4 = r() * TAU;
    this.p5 = r() * TAU;
    this.kKey.fill(NONE);
    this.rKey.fill(NONE);
    this.sKey.fill(NONE);
    // Prefix-sum memo: sum of section slopes for sections [0, aK)
    this.aK = 0;
    this.aSum = 0;
  }

  // --- sections -------------------------------------------------------------

  /** Section type before the no-back-to-back-cliffs rule. */
  _rawType(k) {
    if (k < 2) return T_CRUISE;
    let r = hash3(this.seed, k, 31) * typeWeightSum;
    let t = 0;
    while (t < TYPES.length - 1 && r >= TYPES[t].weight) r -= TYPES[t++].weight;
    if (t === T_CLIFF && k * SC < WORLD.cliffMinD) t = T_CRUISE;
    return t;
  }

  _type(k) {
    const t = this._rawType(k);
    return t === T_CLIFF && this._rawType(k - 1) === T_CLIFF ? T_CRUISE : t;
  }

  _slopeOf(k) {
    if (k < 2) return S0;
    return quant(TYPES[this._type(k)].slope * (0.94 + 0.12 * hash3(this.seed, k, 32)));
  }

  /** Cliff face height of section k (quantised), or 0 if it has no cliff. */
  _cliffH(k) {
    if (this._type(k) !== T_CLIFF) return 0;
    const f = WORLD.cliffFace;
    return quant(f[0] + (f[1] - f[0]) * hash3(this.seed, k, 41));
  }

  /** Whole drop of section k: slope * length plus its cliff band. */
  _drop(k) {
    if (k < 2) return SC * S0;
    const c = this._cliffH(k);
    return SC * this._slopeOf(k) + (c > 0 ? c + CLIFF_DROP : 0);
  }

  /** Sum of section drops over [0, k). Walks from the last answer (usually 0-2 steps). */
  _prefix(k) {
    if (k <= 0) return k * SC * S0;
    let a = this.aK;
    let sum = this.aSum;
    if (Math.abs(k - a) > k) {
      a = 0;
      sum = 0;
    }
    while (a < k) sum += this._drop(a++);
    while (a > k) sum -= this._drop(--a);
    this.aK = a;
    this.aSum = sum;
    return sum;
  }

  _section(k) {
    const i = k & (CACHE - 1);
    if (this.sKey[i] === k) return i;
    const s = this.seed;
    const type = this._type(k);
    const T = TYPES[type];
    const o = i * NP;
    const P = this.sP;

    // Ground type, biased by section: flats are usually groomed, steeps powdery or bumped.
    let ground = G_GROOMED;
    if (k >= 2 && type !== T_CLIFF) {
      let wsum = 0;
      for (let g = 0; g < GROUNDS.length; g++) wsum += this._groundWeight(type, g);
      let r = hash3(s, k, 33) * wsum;
      ground = 0;
      while (ground < GROUNDS.length - 1 && r >= this._groundWeight(type, ground)) r -= this._groundWeight(type, ground++);
    }
    const G = GROUNDS[ground];

    P[o + P_SLOPE] = this._slopeOf(k);
    P[o + P_WIDTH] = k < 2 ? 1 : T.width * (0.92 + 0.16 * hash3(s, k, 34));
    P[o + P_WALL] = k < 2 ? 1 : T.wall * (0.9 + 0.2 * hash3(s, k, 35));
    P[o + P_MEANDER] = k < 2 ? 1 : T.meander * (0.8 + 0.4 * hash3(s, k, 36));
    P[o + P_NOISE] = G.noise;
    P[o + P_RIPPLE] = G.ripple;
    P[o + P_MOGUL] = G.mogul;
    P[o + P_ROCK] = G.rock;
    // Fluted spines on the walls; stronger in tight gullies and steeps.
    const sp = hash3(s, k, 37);
    const spBoost = type === T_GULLY || type === T_STEEP ? 1.3 : 1;
    P[o + P_SPINE] = k < 2 ? 0.25 : sp < 0.35 ? 0.15 : Math.min(1, (0.35 + 0.65 * sp) * spBoost);
    // A side ridge running next to the run (signed: which side).
    const rd = hash3(s, k, 38);
    P[o + P_RIDGE] = k < 2 || type === T_CLIFF || rd > 0.5 ? 0 : (rd < 0.25 ? -1 : 1) * (0.6 + 0.8 * hash3(s, k, 39));
    P[o + P_DRAG] = G.drag;
    P[o + P_GRIP] = G.grip;
    P[o + P_PROPS] = type === T_FLAT ? 0.6 : type === T_GULLY ? 0.75 : type === T_BOWL ? 1.25 : 1;

    // Base drop to the start of this section (closed form, see _blend).
    this.sOff[i] = this._prefix(k) - (SB / 2) * (this._slopeOf(k - 1) - S0);

    if (type === T_CLIFF) {
      this.sCliff[i] = k * SC + SB + 15 + hash3(s, k, 40) * (SC - SB - 15 - CLIFF_AFTER - 20);
      this.sCliffH[i] = this._cliffH(k);
      this.sCliffPh[i] = hash3(s, k, 42) * TAU;
    } else this.sCliff[i] = -1;

    this.sType[i] = type;
    this.sGround[i] = ground;
    this.sKey[i] = k;
    return i;
  }

  _groundWeight(type, g) {
    let w = GROUNDS[g].weight;
    const name = GROUND_NAMES[g];
    if (type === T_FLAT && name === 'groomed') w *= 2.5;
    if (type === T_FLAT && name === 'moguls') w *= 0.3;
    if (type === T_STEEP && (name === 'powder' || name === 'moguls')) w *= 1.6;
    if (type === T_BOWL && name === 'powder') w *= 2;
    if (type === T_GULLY && name === 'rocky') w *= 2;
    return w;
  }

  /**
   * Fill this.b with the section params blended at distance d, and this.baseH with the
   * base height (minus the integral of the blended slope). Returns the cache index of
   * the section d lies in. Inside a section of length SC the slope eases from the
   * previous section's s0 to s1 over the first SB metres with a smoothstep S, so
   *   integral_0^t = s0 t + (s1 - s0) (SB Q(min(t/SB, 1)) + max(0, t - SB)),
   * with Q(x) = x^3 - x^4 / 2 (the integral of smoothstep). Summed over whole sections
   * this telescopes to SC * sum(s_j) - SB/2 (s_(k-1) - s_(-1)); _prefix adds the cliff drops.
   */
  _blend(d) {
    const k = Math.floor(d / SC);
    const t = d - k * SC;
    const i0 = this._section(k - 1);
    const i1 = this._section(k);
    const x = t < SB ? t / SB : 1;
    const w = x * x * (3 - 2 * x);
    const P = this.sP;
    const o0 = i0 * NP;
    const o1 = i1 * NP;
    const b = this.b;
    for (let p = 0; p < NP; p++) b[p] = P[o0 + p] + (P[o1 + p] - P[o0 + p]) * w;
    const s0 = P[o0 + P_SLOPE];
    const ds = P[o1 + P_SLOPE] - s0;
    const Q = x * x * x - 0.5 * x * x * x * x;
    this.wScale = Math.pow(b[P_WIDTH], 0.8);
    this.baseH = -(this.sOff[i1] + s0 * t + ds * (SB * Q + (t > SB ? t - SB : 0)));
    return i1;
  }

  /** Blended meander factor at d (cheap: two cache hits). */
  _meander(d) {
    const k = Math.floor(d / SC);
    const t = d - k * SC;
    const a = this.sP[this._section(k - 1) * NP + P_MEANDER];
    const c = this.sP[this._section(k) * NP + P_MEANDER];
    return a + (c - a) * smoothstep(0, SB, t);
  }

  /** x of the corridor centre at distance d. Fades in so every run starts straight. */
  centerX(d) {
    const fade = smoothstep(0, 220, d);
    if (fade === 0) return 0;
    const m = this._meander(d);
    return (
      fade *
      (WORLD.meanderLong * Math.sin(d / 430 + this.p4) +
        m * (WORLD.meander1 * Math.sin(d / 190 + this.p1) + WORLD.meander2 * Math.sin(d / 83 + this.p2)))
    );
  }

  /** Gully width factor at d (props scale their lateral spread with it). */
  widthAt(d) {
    this._blend(d);
    return this.b[P_WIDTH];
  }

  /** Corridor prop density factor at d. */
  propsAt(d) {
    this._blend(d);
    return this.b[P_PROPS];
  }

  /** Sets this.groundDrag / this.groundGrip for distance d (used by the ride physics). */
  groundAt(d) {
    this._blend(d);
    this.groundDrag = this.b[P_DRAG];
    this.groundGrip = this.b[P_GRIP];
  }

  /** Section type name at d (for ?debug and the sim). */
  sectionName(d) {
    const i = this._section(Math.floor(d / SC));
    return `${TYPE_NAMES[this.sType[i]]}/${GROUND_NAMES[this.sGround[i]]}`;
  }

  /**
   * Cross-section: gentle bowl, steeper walls, flattening to a ridge far out.
   * W widens (bowls) or narrows (gullies) it; rock > 0 terraces the walls into bands.
   */
  gully(u, W, wallK, rock, wScale = Math.pow(W, 0.8)) {
    const a = Math.abs(u) / W;
    const ac = 75 * Math.tanh(a / 75);
    const t = ac - 28;
    let wall = t > 0 ? (0.55 * wallK * t * t) / (t + 8) : 0;
    if (rock > 0 && wall > 0) wall -= rock * (BAND / TAU) * Math.sin((TAU * wall) / BAND);
    return (0.0045 * ac * ac + wall) * wScale;
  }

  height(x, z) {
    const d = -z;
    const si = this._blend(d);
    // Read the section's cliff now: later lookups (kickers) may evict its cache slot.
    const lip = this.sCliff[si];
    const cliffH = this.sCliffH[si];
    const cliffPh = this.sCliffPh[si];
    const b = this.b;
    const W = b[P_WIDTH];
    const u = x - this.centerX(d);
    const au = Math.abs(u);
    const a = au / W; // width-normalised lateral distance
    let h = this.baseH;
    h += 3.5 * Math.sin(d / 160 + this.p3) + 1.6 * Math.sin(d / 61 + this.p1); // long rolls
    h += this.gully(u, W, b[P_WALL], b[P_ROCK], this.wScale);
    const noise = b[P_NOISE];
    h += noise * (0.9 * valueNoise(this.seed, x / 30, d / 30) + 0.16 * valueNoise(this.seed + 101, x / 9, d / 9));

    // Surface texture on the run (fades out up the walls)
    let floor = 1 - smoothstep(20, 34, a);
    if (floor > 0 && (b[P_RIPPLE] > 0 || b[P_MOGUL] > 0)) floor *= 1 - this._parkLane(u, d);
    if (floor > 0) {
      if (b[P_RIPPLE] > 0) {
        // Wind ripples: two crossing wave trains, ~7 and ~11 m.
        h += b[P_RIPPLE] * floor * (0.6 * Math.sin(0.85 * d + 0.3 * u) + 0.4 * Math.sin(0.55 * d - 0.42 * u + this.p5));
      }
      if (b[P_MOGUL] > 0) {
        // Staggered moguls, ~16 m apart down the hill and ~11 m across: rhythm, not pops.
        h += b[P_MOGUL] * floor * Math.sin(0.39 * d + 1.2 * Math.sin(u * 0.08)) * Math.sin(0.57 * u + 0.2 * d);
      }
    }

    // Side ridge / spine next to the run, broken up along its length.
    const rg = b[P_RIDGE];
    if (rg !== 0) {
      // Fixed 12 m half-width whatever the gully width: max gradient ~0.5, a berm to
      // carve up, never a launch ramp.
      const q = ((rg > 0 ? u : -u) - 23 * W) / 12;
      if (q > -1 && q < 1) {
        const bump = (1 - q * q) * (1 - q * q);
        h += Math.abs(rg) * 3 * bump * (0.65 + 0.35 * Math.sin(d / 37 + this.p5));
      }
    }

    // Fluted spines on the walls: ridged noise stretched down the fall line.
    const wallMask = smoothstep(24, 42, a);
    if (wallMask > 0 && b[P_SPINE] > 0) {
      const v = valueNoise(this.seed + 55, u / 19, d / 70);
      const n = 1.05 - Math.sqrt(v * v + 0.01); // 1 - |v| with a rounded crest (no crease)
      h += b[P_SPINE] * 7 * wallMask * n * n;
    }

    // Far walls: big rolling peaks near the mesh edge so the horizon has a skyline.
    const far = smoothstep(55, 108, au);
    if (far > 0) h += far * (12 + 13 * valueNoise(this.seed + 77, x / 60, d / 95));

    // Cliff band
    if (lip >= 0) h += this._cliff(u, d - lip, cliffH, cliffPh);

    h += this.features(u, d);
    return h;
  }

  /**
   * Cliff profile at t metres past the lip. Continuous everywhere: a smooth rock face of
   * height H, then a parabola that a rider at the design speed would follow (anyone
   * slower drops faster than the ground and touches down at a shallow angle), then a
   * concave run-out whose gradient eases back to the section slope.
   */
  _cliff(u, t, H, ph) {
    t -= 3.5 * Math.sin(u / 29 + ph); // the lip wanders a little across the valley
    if (t <= 0) return 0;
    let c = H * smoothstep(0, CF, t);
    if (t < CX1) c += CA * t * t;
    else if (t < CX1 + CX2) {
      const r = t - CX1;
      c += CA * CX1 * CX1 + CE1 * r - (CE1 * r * r) / (2 * CX2);
    } else c += CLIFF_DROP;
    return -c;
  }

  /** 0..1: the groomed lane around a kicker (run-in, ramp, landing), kept free of bumps. */
  _parkLane(u, d) {
    // The run-in starts up to 15 m before the kicker's own cell, so look one cell ahead too.
    const k = Math.floor(d / KC);
    const a = this._laneOf(k, u, d);
    return Math.floor((d + 45) / KC) > k ? Math.max(a, this._laneOf(k + 1, u, d)) : a;
  }

  _laneOf(k, u, d) {
    const i = this._kicker(k);
    if (!this.kOn[i]) return 0;
    const t = d - this.kD0[i];
    const len = this.kLen[i];
    if (t < -45 || t > len + LANE) return 0;
    const along = smoothstep(-45, -25, t) * (1 - smoothstep(len + LANE - 20, len + LANE, t));
    return along * (1 - smoothstep(this.kHW[i] + 3, this.kHW[i] + 9, Math.abs(u - this.kU[i])));
  }

  /** True if [d0, d1] overlaps a cliff zone (lip - CLIFF_BEFORE .. end of run-out). */
  _nearCliff(d0, d1) {
    for (let k = Math.floor(d0 / SC); k <= Math.floor(d1 / SC); k++) {
      const i = this._section(k);
      const lip = this.sCliff[i];
      if (lip >= 0 && d1 > lip - CLIFF_BEFORE - 6 && d0 < lip + CLIFF_AFTER + 6) return true;
    }
    return false;
  }

  /** Lip distance of the cliff at or ahead of d within the next section, or -1. */
  nextCliff(d) {
    for (let k = Math.floor(d / SC); k <= Math.floor(d / SC) + 1; k++) {
      const lip = this.sCliff[this._section(k)];
      if (lip >= 0 && lip + CLIFF_AFTER > d) return lip;
    }
    return -1;
  }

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
      const len = 8 + hash3(s, k, 14) * 4;
      const d0 = k * KC + 30 + hash3(s, k, 12) * (KC - 30 - len - LANE - 4);
      // Keep kickers (run-in, ramp and landing lane) away from cliff bands.
      const on = k >= 1 && hash3(s, k, 11) < WORLD.kickerChance && !this._nearCliff(d0 - 30, d0 + len + LANE);
      this.kKey[i] = k;
      this.kOn[i] = on ? 1 : 0;
      this.kLen[i] = len;
      this.kD0[i] = d0;
      // Narrow gullies pull kickers toward the centre line (off the berms and walls).
      const wLip = Math.min(1, TYPES[this._type(Math.floor((d0 + len) / SC))].width);
      this.kU[i] = (hash3(s, k, 13) - 0.5) * 2 * WORLD.kickerSpread * wLip;
      // Lip angle relative to the slope: ~7..18 deg. Keeps airs floaty (< 2 s) and
      // landings soft even at top speed: impact ~= sqrt((v sin lipAngle)^2 + 2 g H),
      // which drives the landing compression (see scripts/sim.mjs).
      // Steep sections run at top speed, so their lips are a little gentler.
      const secSlope = this._slopeOf(Math.floor((d0 + len) / SC));
      const lipSlope = (0.12 + hash3(s, k, 15) * 0.2) * (secSlope > S0 ? 1 - 3 * (secSlope - S0) : 1);
      this.kH[i] = (lipSlope * len) / 2;
      this.kHW[i] = 3.5 + hash3(s, k, 16) * 2.5;
    }
    return i;
  }

  _roller(k) {
    const i = k & (CACHE - 1);
    if (this.rKey[i] !== k) {
      const s = this.seed;
      const len = 50 + hash3(s, k, 22) * 30;
      const d0 = k * RC + hash3(s, k, 23) * (RC - len);
      this.rKey[i] = k;
      const mid = this._section(Math.floor((d0 + len / 2) / SC));
      const bumpy = GROUND_NAMES[this.sGround[mid]] === 'moguls'; // moguls + rollers stack into pops
      this.rOn[i] = k >= 1 && !bumpy && hash3(s, k, 21) < WORLD.rollerChance && !this._nearCliff(d0, d0 + len) ? 1 : 0;
      this.rLen[i] = len;
      this.rD0[i] = d0;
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

  /** True where props must not spawn: kickers and their landing lanes, cliff run-ins and landings. */
  isKeepClear(x, d, margin = 4) {
    const u = x - this.centerX(d);
    if (Math.abs(u) < 42 && this._nearCliff(d - margin, d + margin)) return true;
    const k = Math.floor(d / KC);
    const i = this._kicker(k);
    if (!this.kOn[i]) return false;
    const t = d - this.kD0[i];
    const len = this.kLen[i];
    if (t < -margin - 20 || t > len + LANE + margin) return false;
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
