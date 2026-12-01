// The slope as a pure function h(x, z). Physics, terrain meshes, obstacle placement
// and the camera all sample this same function, so they always agree.
//
// Coordinates: y is up, the fall line runs toward -z. d = -z is "distance downhill".
//
// Layers, all pure functions of the seed:
// - Sections (WORLD.sectionLength each): cruise, steep, flat, basin, gorge, cliff, each
//   with a ground (groomed, powder, moguls, rocky). Slope changes over a short
//   WORLD.slopeBlend (roll-overs you can float off); width etc. over WORLD.sectionBlend.
//   The slope is integrated in closed form with a memoised, exact prefix sum.
// - The VALLEY: a broad floor with walls, wandering gently (valleyX). The mesh follows it.
// - The TRACK: a worn channel that zig-zags across the valley floor between seeded
//   waypoints (centerX), up to ~40 deg off the fall line.
// - Ledge passages: outside a bend the ground rises into a bench above the track; ride
//   straight on and you drop off its edge back onto the track below.
// - Cliff bands across the whole valley, kickers and rollers on the track.

import { WORLD } from '../config.js';
import { TAU, smoothstep } from '../core/math.js';
import { hash3, mulberry32, valueNoise } from '../core/rng.js';

const KC = WORLD.kickerCell;
const RC = WORLD.rollerCell;
const SC = WORLD.sectionLength;
const SB = WORLD.sectionBlend;
const SL = WORLD.slopeBlend;
const WP = WORLD.trackWaypoint;
const THW = WORLD.trackHalfWidth;
const DROP = 3; // m: kicker backside drop (at least; big kickers drop over 1.5 x their height)
const KS = WORLD.kickerSizes;
const KS_TOTAL = KS.reduce((a, k) => a + k.weight, 0);
const KS_MAXLEN = Math.max(...KS.map((k) => k.len[1]));
const LANE = 50; // m after the lip kept free of props (the landing lane)
const CACHE = 16; // direct-mapped feature caches (fixed size: no memory growth)
const NONE = -0x80000000;
const BAND = 6; // m: height period of the rock-band terraces on the walls
const SPINE_U = 26; // spine spacing across the valley, in width-scaled metres (m at width 1)
const FLOOR = 48; // m: half-width of the valley floor at width 1
const OUTER_IN = 112; // m from the valley centre: outer hills start past the rim (the old mesh edge was 110)
const OUTER_FULL = 190;

// Per-section parameters (blended between neighbours).
const P_SLOPE = 0, P_WIDTH = 1, P_WALL = 2, P_NOISE = 3, P_RIPPLE = 4, P_MOGUL = 5;
const P_ROCK = 6, P_SPINE = 7, P_DRAG = 8, P_GRIP = 9, P_PROPS = 10;
const NP = 11;

const TYPE_NAMES = Object.keys(WORLD.sections);
const TYPES = TYPE_NAMES.map((n) => WORLD.sections[n]);
const T_CRUISE = TYPE_NAMES.indexOf('cruise');
const T_CLIFF = TYPE_NAMES.indexOf('cliff');
const T_FLAT = TYPE_NAMES.indexOf('flat');
const T_STEEP = TYPE_NAMES.indexOf('steep');
const T_BASIN = TYPE_NAMES.indexOf('basin');
const T_GORGE = TYPE_NAMES.indexOf('gorge');
const GROUND_NAMES = Object.keys(WORLD.grounds);
const GROUNDS = GROUND_NAMES.map((n) => WORLD.grounds[n]);
const G_GROOMED = GROUND_NAMES.indexOf('groomed');
const typeWeightSum = TYPES.reduce((a, t) => a + t.weight, 0);

// Slopes and drops are quantised to 1/4096 so prefix sums are exact in float64: the
// base height is bit-identical however the memo walked to it.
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
const STEP_L = WORLD.stepLength;
const CLIFF_DROP = quant(CA * CX1 * CX1 + (CE1 * CX2) / 2); // landing + run-out drop (plus the face)

// Ledge bench: rises from the bend to full height LEDGE_UP m before the track crosses
// back, holds, then sinks back to the track over LEDGE_DOWN m.
const LEDGE_UP = 24;
const LEDGE_HOLD = 25;
const LEDGE_DOWN = 70;
const LEDGE_EDGE = 12; // m: width of the bench edge (a ~40 deg face: steep enough to launch off, wide enough not to alias on the mesh)
const LEDGE_AWAY = 18; // m the track must be from the straight line before the bench rises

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
    this.kSize = new Uint8Array(CACHE); // index into WORLD.kickerSizes
    this.kDrop = new Float32Array(CACHE);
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
    this.sKind = new Uint8Array(CACHE); // 0 none, 1 cliff band, 2 step
    // Track waypoints (offset from the valley centre) and the ledge after each one
    this.wKey = new Int32Array(CACHE);
    this.wO = new Float64Array(CACHE);
    this.lOn = new Uint8Array(CACHE);
    this.lSide = new Int8Array(CACHE);
    this.lH = new Float32Array(CACHE);
    this.lD0 = new Float64Array(CACHE); // bend (waypoint) distance
    this.lDc = new Float64Array(CACHE); // where the track crosses back under the straight line
    this.lDa = new Float64Array(CACHE); // where the track is far enough away for the bench to rise

    /** Blended section params at the last sampled d (scratch, see _blend). */
    this.b = new Float64Array(NP);
    this.baseH = 0;
    this.wScale = 1;
    /** Track centre x and its slope dx/dd at the last _track(d). */
    this.tX = 0;
    this.tSlope = 0;

    /** Side output of height(): how much of the last sample was kicker (0..1). Used for colouring. */
    this.kickerWeight = 0;
    /** Side output of height(): 1 on the groomed track, 0 off it. Used for colouring. */
    this.trackWeight = 0;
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
    this.wKey.fill(NONE);
    this._bD = NaN; // _blend / _track memo (NaN never equals anything)
    this._bK = 0;
    this._bI = 0;
    this._tD = NaN;
    // Prefix-sum memo: sum of section drops for sections [0, aK)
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

  /** Drop feature of section k: 0 none, 1 cliff band, 2 step (a short, sharp drop). */
  _kind(k) {
    if (k < 2) return 0;
    if (this._type(k) === T_CLIFF) return 1;
    return k * SC >= WORLD.stepMinD && hash3(this.seed, k, 43) < WORLD.stepChance ? 2 : 0;
  }

  /** Face height of section k's cliff or step (quantised), or 0. */
  _cliffH(k) {
    const kind = this._kind(k);
    if (kind === 0) return 0;
    const f = kind === 1 ? WORLD.cliffFace : WORLD.stepHeight;
    return quant(f[0] + (f[1] - f[0]) * hash3(this.seed, k, 41));
  }

  /** Whole drop of section k: slope * length plus its cliff band or step. */
  _drop(k) {
    if (k < 2) return SC * S0;
    const kind = this._kind(k);
    const c = kind ? this._cliffH(k) : 0;
    return SC * this._slopeOf(k) + (kind === 1 ? c + CLIFF_DROP : c);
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

    // Ground type, biased by section: flats are usually groomed, gorges rocky.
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
    P[o + P_NOISE] = G.noise;
    P[o + P_RIPPLE] = G.ripple;
    P[o + P_MOGUL] = G.mogul;
    P[o + P_ROCK] = type === T_GORGE ? Math.max(G.rock, 0.8) : G.rock;
    const sp = hash3(s, k, 37);
    P[o + P_SPINE] = k < 2 ? 0.25 : type === T_GORGE ? 1 : sp < 0.35 ? 0.15 : 0.35 + 0.65 * sp;
    P[o + P_DRAG] = G.drag;
    P[o + P_GRIP] = G.grip;
    P[o + P_PROPS] = type === T_FLAT ? 0.7 : type === T_GORGE ? 0.5 : type === T_BASIN ? 1.3 : 1;

    // Base drop to the start of this section (closed form, see _blend).
    this.sOff[i] = this._prefix(k) - (SL / 2) * (this._slopeOf(k - 1) - S0);

    const kind = this._kind(k);
    this.sKind[i] = kind;
    if (kind === 1) this.sCliff[i] = k * SC + 70 + hash3(s, k, 40) * (SC - 70 - CLIFF_AFTER - 15);
    else if (kind === 2) this.sCliff[i] = k * SC + SL + 25 + hash3(s, k, 40) * (SC - SL - 25 - STEP_L - 45);
    else this.sCliff[i] = -1;
    this.sCliffH[i] = kind ? this._cliffH(k) : 0;
    this.sCliffPh[i] = hash3(s, k, 42) * TAU;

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
    if (type === T_BASIN && name === 'powder') w *= 2;
    if (type === T_GORGE && name === 'rocky') w *= 3;
    return w;
  }

  /**
   * Fill this.b with the section params blended at distance d, and this.baseH with the
   * base height (minus the integral of the slope). Returns the cache index of the
   * section d lies in. Inside a section of length SC the slope eases from the previous
   * section's s0 to s1 over the first SL metres with a smoothstep S, so
   *   integral_0^t = s0 t + (s1 - s0) (SL Q(min(t/SL, 1)) + max(0, t - SL)),
   * with Q(x) = x^3 - x^4 / 2 (the integral of smoothstep). Summed over whole sections
   * this telescopes to SC * sum(s_j) - SL/2 (s_(k-1) - s_(-1)); _prefix adds cliff drops.
   * SL is short (40 m): going from a flat into a steep is a roll-over you can float off.
   */
  _blend(d) {
    // Terrain rows sample ~50 points at the same d: reuse the last result while its
    // section slot is still cached.
    if (d === this._bD && this.sKey[this._bI] === this._bK) return this._bI;
    const k = Math.floor(d / SC);
    const t = d - k * SC;
    const i0 = this._section(k - 1);
    const i1 = this._section(k);
    const xb = t < SB ? t / SB : 1;
    const w = xb * xb * (3 - 2 * xb);
    const P = this.sP;
    const o0 = i0 * NP;
    const o1 = i1 * NP;
    const b = this.b;
    for (let p = 0; p < NP; p++) b[p] = P[o0 + p] + (P[o1 + p] - P[o0 + p]) * w;
    const s0 = P[o0 + P_SLOPE];
    const ds = P[o1 + P_SLOPE] - s0;
    const x = t < SL ? t / SL : 1;
    b[P_SLOPE] = s0 + ds * x * x * (3 - 2 * x);
    const Q = x * x * x - 0.5 * x * x * x * x;
    this.wScale = Math.pow(Math.max(1, b[P_WIDTH]), 0.8); // narrow gorges keep full wall height (steeper)
    this.baseH = -(this.sOff[i1] + s0 * t + ds * (SL * Q + (t > SL ? t - SL : 0)));
    this._bD = d;
    this._bK = k;
    this._bI = i1;
    return i1;
  }

  // --- valley and track --------------------------------------------------------

  /** x of the valley centre at distance d (gentle; the terrain mesh follows it). */
  valleyX(d) {
    const fade = smoothstep(0, 220, d);
    if (fade === 0) return 0;
    return fade * (WORLD.meanderLong * Math.sin(d / 430 + this.p4) + WORLD.meander1 * Math.sin(d / 190 + this.p1));
  }

  _valleySlope(d) {
    // d/dd of valleyX (the fade term matters only in the first 220 m)
    const fade = smoothstep(0, 220, d);
    return fade * ((WORLD.meanderLong / 430) * Math.cos(d / 430 + this.p4) + (WORLD.meander1 / 190) * Math.cos(d / 190 + this.p1));
  }

  /** Random track offset from the valley centre at waypoint j (pure). Mostly alternates sides. */
  _wpBase(j) {
    if (j < 2) return 0;
    const s = this.seed;
    const type = this._type(Math.floor((j * WP) / SC));
    const flip = hash3(s, j, 51) < WORLD.trackAlternate ? 1 : -1;
    const side = (j & 1 ? 1 : -1) * flip;
    const mag = TYPES[type].swing * (0.6 + 0.4 * hash3(s, j, 52));
    return side * mag * (j === 2 ? 0.5 : 1);
  }

  /**
   * Ledge plan for bend j (only j % 3 == 0 can be a ledge bend). A rider who doesn't
   * carve there keeps going straight, near x = o_j, while the track swings away to
   * o_(j+1). For a ledge, waypoint j+2 is placed beyond o_j, so the track comes back
   * across that straight line during the next segment. Returns o_(j+2), or NaN.
   * Pure: it reads only unforced waypoints (j and j+1 are never j+2 of another plan).
   */
  _ledgePlan(j) {
    if (j % 3 !== 0 || j * WP < WORLD.ledgeMinD) return NaN;
    const s = this.seed;
    if (hash3(s, j, 53) >= WORLD.ledgeChance) return NaN;
    const o0 = this._wpBase(j);
    const o1 = this._wpBase(j + 1);
    if (Math.abs(o0 - o1) < 28) return NaN;
    // No cliff band anywhere in the passage, and no step where you land off the ledge
    // (the track crosses back during segment j+1).
    if (this._nearCliff(j * WP - 30, (j + 3) * WP, true) || this._nearCliff((j + 1) * WP - 40, (j + 2) * WP + 80)) return NaN;
    const side = o0 > o1 ? 1 : -1;
    const lim = TYPES[this._type(Math.floor(((j + 2) * WP) / SC))].swing + 10;
    const o2 = Math.max(-lim, Math.min(lim, o0 + side * (14 + 10 * hash3(s, j, 55))));
    return side * (o2 - o0) >= 9 ? o2 : NaN;
  }

  /** Track offset from the valley centre at waypoint j (pure). */
  _wpOffset(j) {
    if (j >= 2 && j % 3 === 2) {
      const forced = this._ledgePlan(j - 2);
      if (forced === forced) return forced; // not NaN
    }
    return this._wpBase(j);
  }

  /** Waypoint j and the ledge passage that may follow it. */
  _wp(j) {
    const i = j & (CACHE - 1);
    if (this.wKey[i] === j) return i;
    const o0 = this._wpOffset(j);
    const o1 = this._wpOffset(j + 1);
    const o2 = this._wpOffset(j + 2);
    this.wO[i] = o0;
    this.lOn[i] = 0;
    // Ledge bend (see _ledgePlan): the ground on o0's side of the track rises into a
    // bench whose edge the track passes under where it comes back across x = o0.
    const away = o0 - o1;
    const d0 = j * WP;
    if (this._ledgePlan(j) === o2) {
      // Where the smoothstep from o1 to o2 passes o0: S(f) = r -> f = 1/2 - sin(asin(1 - 2r) / 3)
      const r = away / (o2 - o1);
      const f = 0.5 - Math.sin(Math.asin(1 - 2 * r) / 3);
      const dc = (j + 1) * WP + f * WP;
      // The bench starts to rise only once the track is AWAY m from the straight line,
      // so a rider who missed the bend is already well up on it, not on its edge.
      const ra = Math.min(1, LEDGE_AWAY / Math.abs(away));
      const fa = 0.5 - Math.sin(Math.asin(1 - 2 * ra) / 3);
      this.lDa[i] = d0 + fa * WP;
      {
        const lh = WORLD.ledgeHeight;
        this.lOn[i] = 1;
        this.lSide[i] = away > 0 ? 1 : -1;
        this.lH[i] = lh[0] + (lh[1] - lh[0]) * hash3(this.seed, j, 54);
        this.lD0[i] = d0;
        this.lDc[i] = dc;
      }
    }
    this.wKey[i] = j;
    return i;
  }

  /** Sets this.tX (track centre) and this.tSlope (its dx/dd) at d. */
  _track(d) {
    if (d === this._tD) return; // same row: tX / tSlope are still valid
    this._tD = d;
    const j = Math.floor(d / WP);
    const t = d / WP - j;
    const a = this.wO[this._wp(j)];
    const c = this.wO[this._wp(j + 1)];
    const fade = smoothstep(150, 350, d);
    const sm = t * t * (3 - 2 * t);
    this.tX = this.valleyX(d) + fade * (a + (c - a) * sm);
    this.tSlope = this._valleySlope(d) + (fade * (c - a) * 6 * t * (1 - t)) / WP;
  }

  /** x of the track centre at distance d. Every run starts straight down the middle. */
  centerX(d) {
    this._track(d);
    return this.tX;
  }

  /** Valley width factor at d (props scale their lateral spread with it). */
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
   * Blend weights of each ground type at d (read-only, for colouring and props), in
   * `out` indexed like WORLD.grounds (groomed, powder, moguls, rocky). Sums to 1 and
   * follows the same smoothstep section blend as the shape, so tints fade with the ground.
   */
  groundWeights(d, out) {
    const k = Math.floor(d / SC);
    const t = d - k * SC;
    const g0 = this.sGround[this._section(k - 1)];
    const g1 = this.sGround[this._section(k)];
    const x = t < SB ? t / SB : 1;
    const w = x * x * (3 - 2 * x);
    out.fill(0);
    out[g0] += 1 - w;
    out[g1] += w;
    return out;
  }

  /**
   * Valley cross-section: a broad, nearly flat floor (half-width FLOOR * W), walls that
   * steepen, and a ridge far out. rock > 0 terraces the walls into bands.
   */
  valley(u, W, wallK, rock, wScale) {
    const a = Math.abs(u) / W;
    const ac = 110 * Math.tanh(a / 110);
    const t = ac - FLOOR;
    let wall = t > 0 ? (0.55 * wallK * t * t) / (t + 8) : 0;
    if (rock > 0 && wall > 0) wall -= rock * (BAND / TAU) * Math.sin((TAU * wall) / BAND);
    return (0.0006 * ac * ac + wall) * wScale;
  }

  height(x, z) {
    const d = -z;
    const si = this._blend(d);
    // Read the section's cliff now: later lookups (kickers) may evict its cache slot.
    const lip = this.sCliff[si];
    const cliffH = this.sCliffH[si];
    const cliffPh = this.sCliffPh[si];
    const cliffKind = this.sKind[si];
    const b = this.b;
    const W = b[P_WIDTH];
    const vx = this.valleyX(d);
    const uv = x - vx; // from the valley centre
    const auv = Math.abs(uv);
    const a = auv / W;

    this._track(d);
    // Perpendicular distance from the track centre (the track runs at an angle).
    const ut = (x - this.tX) / Math.sqrt(1 + this.tSlope * this.tSlope);
    const aut = Math.abs(ut);

    let h = this.baseH;
    h += 3.5 * Math.sin(d / 160 + this.p3) + 1.6 * Math.sin(d / 61 + this.p1); // long rolls
    h += this.valley(uv, W, b[P_WALL], b[P_ROCK], this.wScale);
    const noise = b[P_NOISE];
    h += noise * (0.9 * valueNoise(this.seed, x / 30, d / 30) + 0.16 * valueNoise(this.seed + 101, x / 9, d / 9));

    // The track: a groomed, slightly worn ribbon with very soft banks.
    h -= WORLD.trackDepth * (1 - smoothstep(THW - 2, THW + 10, aut));
    this.trackWeight = 1 - smoothstep(THW - 1, THW + 2.5, aut);

    // Ledge benches from the last three bends.
    const jw = Math.floor(d / WP);
    for (let j = jw - 2; j <= jw; j++) {
      const i = this._wp(j);
      if (!this.lOn[i]) continue;
      const dc = this.lDc[i];
      if (d <= this.lD0[i] || d >= dc + LEDGE_HOLD + LEDGE_DOWN) continue;
      // The edge wanders a little so the rock face doesn't read as a ruler line.
      const side = this.lSide[i] * ut - 1.5 * Math.sin(d / 17 + this.p3) - 0.8 * Math.sin(d / 7.3 + this.p1);
      if (side <= THW + 0.5) continue;
      const rise = smoothstep(this.lDa[i], dc - LEDGE_UP, d) * (1 - smoothstep(dc + LEDGE_HOLD, dc + LEDGE_HOLD + LEDGE_DOWN, d));
      h += this.lH[i] * rise * smoothstep(THW + 0.5, THW + 0.5 + LEDGE_EDGE, side);
    }

    // Cliff band or step across the whole valley
    if (lip >= 0) h += cliffKind === 1 ? this._cliff(uv, d - lip, cliffH, cliffPh) : this._step(uv, d - lip, cliffH, cliffPh);

    // Surface texture on the valley floor (fades out up the walls)
    let floor = 1 - smoothstep(FLOOR - 6, FLOOR + 6, a);
    if (floor > 0) floor *= 1 - this._parkLane(ut, d); // kicker lanes stay smooth (never section-dependent)
    if (floor > 0) {
      // Off the groomed track the snow is wind-rippled: it reads as off-piste at a
      // glance, and rides a little bumpier.
      const off = 1 - this.trackWeight;
      if (off > 0) h += 0.12 * off * floor * Math.sin(0.7 * d + 0.35 * x + this.p2) * Math.sin(0.43 * x - 0.3 * d);
      if (b[P_RIPPLE] > 0) {
        // Wind ripples: two crossing wave trains, ~7 and ~11 m.
        h += b[P_RIPPLE] * floor * (0.6 * Math.sin(0.85 * d + 0.3 * x) + 0.4 * Math.sin(0.55 * d - 0.42 * x + this.p5));
      }
      if (b[P_MOGUL] > 0) {
        // Staggered moguls, ~16 m apart down the hill and ~11 m across: rhythm, not pops.
        h += b[P_MOGUL] * floor * Math.sin(0.39 * d + 1.2 * Math.sin(x * 0.08)) * Math.sin(0.57 * x + 0.2 * d);
      }
    }

    // Fluted spines on the walls: ridged noise stretched down the fall line. Laid out
    // across the valley in width-scaled units (uv / W, like the wall itself), so where
    // the valley narrows the flutes move in with the wall. In plain metres they cut
    // across a narrowing wall and a crest could close off a gully: a pit with no way out.
    const wallMask = smoothstep(FLOOR - 4, FLOOR + 14, a);
    if (wallMask > 0 && b[P_SPINE] > 0) {
      const v = valueNoise(this.seed + 55, uv / (W * SPINE_U), d / 70);
      // 1 - |v| with a rounded crest (no crease). Narrow valleys pack the flutes closer,
      // so their crests get more rounding (c) to stay as soft; normalised to the same top.
      const c = 0.1 * Math.pow(W, -1.25);
      const n = ((1.05 - Math.sqrt(v * v + c * c)) / (1.05 - c)) * 0.95;
      h += b[P_SPINE] * 7 * wallMask * n * n;
    }

    // Upper walls: craggy ribs and bumps (seen close up from the wingsuit). Fades in
    // above the floor's edge, so the riding area and the lower wall stay as they were.
    // Stretched down the fall line like everything off the floor: no closed pits.
    const crag = smoothstep(FLOOR + 6, FLOOR + 34, a);
    if (crag > 0) {
      const cv = valueNoise(this.seed + 61, x / 24, d / 52);
      const rib = 1.05 - Math.sqrt(cv * cv + 0.02); // ridged ribs, rounded crests
      h += crag * (3.2 * rib * rib + 0.9 * valueNoise(this.seed + 63, x / 9.5, d / 17));
    }

    // Far walls: big rolling peaks near the mesh edge so the horizon has a skyline.
    const far = smoothstep(60, 108, auv);
    if (far > 0) h += far * (12 + 13 * valueNoise(this.seed + 77, x / 60, d / 95));

    // Outer land beyond the valley rim (reached by flying over the walls): rolling hills
    // drawn as long ridges and gullies down the fall line. Every layer is stretched along
    // d, so its downhill gradient stays small (<= ~0.2 summed, typically far less) and
    // the base slope keeps winning: no closed pits a rider could land in and stall.
    const outer = smoothstep(OUTER_IN, OUTER_FULL, auv);
    if (outer > 0) {
      const sw = valueNoise(this.seed + 201, x / 230, d / 900); // broad swells
      const md = valueNoise(this.seed + 203, x / 85, d / 500); // smaller hills
      const rv = valueNoise(this.seed + 205, x / 140, d / 700);
      const rn = 1.05 - Math.sqrt(rv * rv + 0.01); // ridged: sharp crests, round gullies
      // Mid-scale ridges and small knolls so the hills read as landforms, not blobs.
      const mv = valueNoise(this.seed + 207, x / 48, d / 210);
      const mr = 1.05 - Math.sqrt(mv * mv + 0.015);
      const kn = valueNoise(this.seed + 209, x / 17, d / 70);
      h += outer * (36 * sw + 14 * md + 22 * rn * rn + 7 * mr * mr + 1.8 * kn - 4);
    }

    h += this.features(ut, d);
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

  /**
   * Step: a sharp roll-over and a short steep pitch of height H over STEP_L metres
   * (smoothstep, steepest ~0.4-0.7 extra). Fast riders float off the top and land on
   * the pitch; slow ones ride it. Continuous, like everything else.
   */
  _step(u, t, H, ph) {
    t -= 4 * Math.sin(u / 23 + ph);
    if (t <= 0) return 0;
    return -H * smoothstep(0, STEP_L, t);
  }

  /** True if [d0, d1] overlaps a cliff or step zone (run-in .. end of the landing). */
  _nearCliff(d0, d1, bandsOnly = false) {
    for (let k = Math.floor(d0 / SC); k <= Math.floor(d1 / SC); k++) {
      const i = this._section(k);
      const lip = this.sCliff[i];
      if (lip < 0 || (bandsOnly && this.sKind[i] !== 1)) continue;
      const after = this.sKind[i] === 1 ? CLIFF_AFTER : STEP_L + 30;
      if (d1 > lip - CLIFF_BEFORE - 6 && d0 < lip + after + 6) return true;
    }
    return false;
  }

  /** True if [d0, d1] overlaps a ledge passage (bend .. bench back down). */
  _nearLedge(d0, d1) {
    for (let j = Math.floor(d0 / WP) - 2; j <= Math.floor(d1 / WP); j++) {
      const i = this._wp(j);
      if (this.lOn[i] && d1 > this.lD0[i] && d0 < this.lDc[i] + LEDGE_HOLD + LEDGE_DOWN) return true;
    }
    return false;
  }

  /** Lip distance of the cliff band (not steps) at or ahead of d within the next section, or -1. */
  nextCliff(d) {
    for (let k = Math.floor(d / SC); k <= Math.floor(d / SC) + 1; k++) {
      const i = this._section(k);
      const lip = this.sCliff[i];
      if (lip >= 0 && this.sKind[i] === 1 && lip + CLIFF_AFTER > d) return lip;
    }
    return -1;
  }

  /** Side (+1 / -1) of the track where a ledge bench stands at d, or 0. */
  ledgeSide(d) {
    for (let j = Math.floor(d / WP) - 2; j <= Math.floor(d / WP); j++) {
      const i = this._wp(j);
      if (this.lOn[i] && d > this.lD0[i] && d < this.lDc[i] + LEDGE_HOLD + LEDGE_DOWN) return this.lSide[i];
    }
    return 0;
  }

  /** The ledge passage active at d (bench up or edge ahead), written to out, or null. */
  ledgeAt(d, out) {
    for (let j = Math.floor(d / WP) - 2; j <= Math.floor(d / WP); j++) {
      const i = this._wp(j);
      if (this.lOn[i] && d > this.lD0[i] && d < this.lDc[i] + LEDGE_HOLD + LEDGE_DOWN) {
        out.d0 = this.lD0[i];
        out.dc = this.lDc[i];
        out.side = this.lSide[i];
        out.h = this.lH[i];
        return out;
      }
    }
    return null;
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
      // Size class by weight, then its ranges.
      let pick = hash3(s, k, 17) * KS_TOTAL;
      let size = 0;
      while (size < KS.length - 1 && pick >= KS[size].weight) pick -= KS[size++].weight;
      const ks = KS[size];
      const len = ks.len[0] + hash3(s, k, 14) * (ks.len[1] - ks.len[0]);
      const d0 = k * KC + 24 + hash3(s, k, 12) * (KC - 24 - KS_MAXLEN - LANE - 4);
      // Kickers sit where the track runs close to the fall line (they face downhill),
      // away from cliff bands and ledge passages.
      this._track(d0 + len);
      const straight = Math.abs(this.tSlope) < 0.42;
      const on =
        k >= 1 && straight && hash3(s, k, 11) < WORLD.kickerChance && !this._nearCliff(d0 - 24, d0 + len + LANE) && !this._nearLedge(d0 - 24, d0 + len + LANE);
      this.kKey[i] = k;
      this.kOn[i] = on ? 1 : 0;
      this.kLen[i] = len;
      this.kD0[i] = d0;
      this.kU[i] = (hash3(s, k, 13) - 0.5) * 2 * WORLD.kickerSpread;
      // Lip slope relative to the run, by size (WORLD.kickerSizes). Landings stay soft:
      // impact ~= sqrt(2 g peak height), which drives the landing compression (see
      // scripts/sim.mjs). Steep sections run at top speed, so their lips are a little gentler.
      const secSlope = this._slopeOf(Math.floor((d0 + len) / SC));
      const lipSlope = (ks.lip[0] + hash3(s, k, 15) * (ks.lip[1] - ks.lip[0])) * (secSlope > S0 ? Math.max(0.5, 1 - 3 * (secSlope - S0)) : 1);
      this.kH[i] = (lipSlope * len) / 2;
      this.kHW[i] = ks.hw[0] + hash3(s, k, 16) * (ks.hw[1] - ks.hw[0]);
      this.kSize[i] = size;
      this.kDrop[i] = Math.max(DROP, 1.5 * this.kH[i]);
    }
    return i;
  }

  _roller(k) {
    const i = k & (CACHE - 1);
    if (this.rKey[i] !== k) {
      const s = this.seed;
      const len = 50 + hash3(s, k, 22) * 30;
      const d0 = k * RC + hash3(s, k, 23) * (RC - len);
      const mid = this._section(Math.floor((d0 + len / 2) / SC));
      const bumpy = GROUND_NAMES[this.sGround[mid]] === 'moguls'; // moguls + rollers stack into pops
      this.rKey[i] = k;
      this.rOn[i] = k >= 1 && !bumpy && hash3(s, k, 21) < WORLD.rollerChance && !this._nearCliff(d0, d0 + len) && !this._nearLedge(d0, d0 + len) ? 1 : 0;
      this.rLen[i] = len;
      this.rD0[i] = d0;
      this.rA[i] = 0.45 + hash3(s, k, 24) * 0.35;
      this.rLam[i] = 20 + hash3(s, k, 25) * 8;
    }
    return i;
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

  /** Kickers and rollers. u is the (perpendicular) offset from the track centre. */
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
      const drop = this.kDrop[i];
      if (t >= 0 && t <= len + drop) {
        const lat = Math.abs(u - this.kU[i]);
        const hw = this.kHW[i];
        if (lat < hw) {
          const side = 1 - smoothstep(hw - 1.8, hw, lat);
          const q = t / len;
          const prof = t <= len ? q * q : 1 - smoothstep(len, len + drop, t);
          const w = prof * side;
          h += this.kH[i] * w;
          this.kickerWeight = w;
        }
      }
    }

    // Rollers: a short section of sine waves across the track. Pop you at speed.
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

  /** True where props must not spawn: kickers and their lanes, cliff and ledge landings. */
  isKeepClear(x, d, margin = 4) {
    if (Math.abs(x - this.valleyX(d)) < 60 && this._nearCliff(d - margin, d + margin)) return true;
    this._track(d);
    const u = (x - this.tX) / Math.sqrt(1 + this.tSlope * this.tSlope);
    // Ledge passages: the track where you drop in, and the bench line leading to the edge.
    for (let j = Math.floor(d / WP) - 2; j <= Math.floor(d / WP); j++) {
      const i = this._wp(j);
      if (!this.lOn[i]) continue;
      const dc = this.lDc[i];
      if (d > dc - 45 && d < dc + 45 && Math.abs(u) < THW + 8) return true;
      // The straight line from the bend to the edge (x near the bend's track position).
      if (d > this.lD0[i] && d < dc && Math.abs(x - (this.valleyX(d) + this.wO[i])) < 9) return true;
    }
    const k = Math.floor(d / KC);
    const i = this._kicker(k);
    if (!this.kOn[i]) return false;
    const t = d - this.kD0[i];
    const len = this.kLen[i];
    if (t < -margin - 20 || t > len + LANE + margin) return false;
    if (Math.abs(u - this.kU[i]) < this.kHW[i] + margin) return true; // the run-in, kicker and landing line
    return false;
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
        out.size = this.kSize[i];
        return out;
      }
    }
    return null;
  }
}
