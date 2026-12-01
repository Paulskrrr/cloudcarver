// Landmarks: rare one-off set pieces. A chairlift with moving chairs, a wooden ski hut,
// a chapel, an igloo, snowmen, a parked groomer, a cairn with prayer flags, a lookout
// tower, a rock arch over the track and a hot-air balloon. Further down, specials unlock
// with distance (WORLD.landmarkUnlockD): a plane wreck (1 km), an observatory (5 km),
// mammoth bones (10 km), a stone circle (15 km) and a crashed saucer (20 km).
//
// At most one per terrain chunk, rolled from the chunk's own seeded RNG (separate from
// the props' stream, so trees and rocks keep their layout). Each piece validates its
// whole spot first (off the track, out of kicker lanes and cliff landings, flat enough,
// clear of rock faces) and only then writes instances; a roll that finds no spot leaves
// the chunk empty.
//
// Rendering follows the props: one InstancedMesh per kit with a fixed instance block per
// chunk slot, zero-scaled when unused, hidden while no slot uses it. Colliders go into
// the chunk's prop collider list (Obstacles copies `cols`), and Obstacles asks
// `blocks()` so no tree grows through a roof or under the lift line.
//
// ?lm=<type> forces that type in every chunk where it fits (for looking at one).
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { ARCH, buildLandmarkKits, HENGE, LIFT } from '../art/landmarks.js';
import { mulberry32 } from '../core/rng.js';
import { TAU } from '../core/math.js';

const TRACK = WORLD.trackHalfWidth;
const EDGE = WORLD.chunkWidth / 2 - 6;
const TYPES = Object.keys(WORLD.landmarkWeights);
const CHAIR_SPACING = 9.5; // m along the cable loop
const CHAIR_SPEED = 2.2; // m/s

function forcedType() {
  try {
    const v = new URLSearchParams(globalThis.location?.search || '').get('lm');
    return TYPES.includes(v) ? v : null;
  } catch {
    return null;
  }
}

export class Landmarks {
  constructor(scene, hf, slots, materials, obstacles) {
    this.hf = hf;
    this.slots = slots;
    this.L = WORLD.chunkLength;
    this.obs = obstacles;
    this.forced = forcedType();
    // One pool per unlock tier, sorted by unlock distance: a chunk uses the last tier it has
    // reached. Built once, so populate() allocates nothing.
    const unlock = (t) => WORLD.landmarkUnlockD[t] || 0;
    const tiers = [...new Set(TYPES.map(unlock))].sort((a, b) => a - b);
    this.pools = tiers.map((d) => {
      const types = TYPES.filter((t) => unlock(t) <= d);
      return { d, types, total: types.reduce((a, t) => a + WORLD.landmarkWeights[t], 0) };
    });

    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this.kits = {};
    for (const [name, k] of Object.entries(buildLandmarkKits())) {
      const mesh = new THREE.InstancedMesh(k.geo, materials[k.mat] || materials.tree, slots * k.per);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.castShadow = k.shadow;
      mesh.receiveShadow = true;
      mesh.frustumCulled = false;
      mesh.visible = false;
      for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, this._zero);
      scene.add(mesh);
      this.kits[name] = { mesh, per: k.per, used: new Int32Array(slots) };
    }
    this.kind = new Array(slots).fill(null); // landmark type per slot (or null)
    this.anim = new Array(slots).fill(null); // lift loop / balloon bob per slot
    this.cols = []; // x, z, r, top for the chunk being populated
    this.excl = []; // ax, az, bx, bz, r: capsules other props keep out of
    this.t = 0;

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._e = new THREE.Euler(0, 0, 0, 'YXZ');
    this._n = new THREE.Vector3();
    this._a = new THREE.Vector3();
    this._b = new THREE.Vector3();
    this._Z = new THREE.Vector3(0, 0, 1);
    this._spot = { x: 0, z: 0, d: 0, side: 1, h: 0, lo: 0, hi: 0 };
  }

  /** Clears slot `slot` and maybe places chunk k's landmark. Fills `cols` and `excl`. */
  populate(slot, k) {
    this._slot = slot;
    this.cols.length = 0;
    this.excl.length = 0;
    for (const kit of Object.values(this.kits)) {
      for (let i = 0; i < kit.used[slot]; i++) kit.mesh.setMatrixAt(slot * kit.per + i, this._zero);
      if (kit.used[slot]) kit.mesh.instanceMatrix.needsUpdate = true;
      kit.used[slot] = 0;
    }
    this.kind[slot] = null;
    this.anim[slot] = null;

    const d0 = k * this.L;
    if (d0 >= WORLD.landmarkMinD) {
      const rng = mulberry32((this.hf.seed ^ Math.imul(k + 7, 0x632be5ab)) >>> 0);
      let type = null;
      if (rng() < WORLD.landmarkChance) {
        // Only types unlocked by this distance take part; the roll is over their weights.
        const pool = this._pool(d0);
        let r = rng() * pool.total;
        for (const t of pool.types) {
          type = t;
          r -= WORLD.landmarkWeights[t];
          if (r <= 0) break;
        }
      }
      if (this.forced) type = this.forced;
      if (type && this['_' + type](rng, d0)) this.kind[slot] = type;
    }

    for (const kit of Object.values(this.kits)) {
      let any = false;
      for (let s = 0; s < this.slots && !any; s++) any = kit.used[s] > 0;
      kit.mesh.visible = any;
    }
  }

  /** The weighted pool of landmark types unlocked at distance d. */
  _pool(d) {
    let p = this.pools[0];
    for (const q of this.pools) if (q.d <= d) p = q;
    return p;
  }

  /** True if a prop of radius r at (x, z) would intrude on this chunk's landmark. */
  blocks(x, z, r) {
    const e = this.excl;
    for (let i = 0; i < e.length; i += 5) {
      const ax = e[i], az = e[i + 1], dx = e[i + 2] - ax, dz = e[i + 3] - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l2)) : 0;
      const px = x - ax - t * dx, pz = z - az - t * dz;
      const rr = r + e[i + 4];
      if (px * px + pz * pz < rr * rr) return true;
    }
    return false;
  }

  /** Moves the lift chairs along their cables and bobs the balloons. */
  update(dt) {
    this.t += dt;
    const t = this.t;
    for (let s = 0; s < this.slots; s++) {
      const a = this.anim[s];
      if (!a) continue;
      if (a.type === 'lift') this._moveChairs(a, t);
      else {
        const m = this.kits.balloon.mesh;
        this._e.set(0, a.yaw + t * 0.025, 0);
        this._p.set(a.x, a.y + Math.sin(t * 0.35 + a.ph) * 1.6, a.z);
        m.setMatrixAt(a.id, this._m.compose(this._p, this._q.setFromEuler(this._e), this._s.setScalar(a.s)));
        m.instanceMatrix.needsUpdate = true;
      }
    }
  }

  // --- placement helpers ---------------------------------------------------------------

  _put(name, x, y, z, yaw = 0, pitch = 0, roll = 0, s = 1) {
    const kit = this.kits[name];
    const slot = this._slot;
    if (kit.used[slot] >= kit.per) return -1;
    const id = slot * kit.per + kit.used[slot]++;
    this._e.set(pitch, yaw, roll);
    this._p.set(x, y, z);
    kit.mesh.setMatrixAt(id, this._m.compose(this._p, this._q.setFromEuler(this._e), this._s.setScalar(s)));
    kit.mesh.instanceMatrix.needsUpdate = true;
    return id;
  }

  /** A kit instance stretched from a to b along its local z (cable spans). */
  _span(name, a, b) {
    const kit = this.kits[name];
    const slot = this._slot;
    if (kit.used[slot] >= kit.per) return;
    const id = slot * kit.per + kit.used[slot]++;
    const dir = this._b.copy(b).sub(a);
    const len = dir.length();
    this._q.setFromUnitVectors(this._Z, dir.multiplyScalar(1 / len));
    kit.mesh.setMatrixAt(id, this._m.compose(a, this._q, this._s.set(1, 1, len)));
    kit.mesh.instanceMatrix.needsUpdate = true;
  }

  /** World x, z of local (lx, lz) on a piece at (x, z) turned by yaw. */
  _w(x, z, yaw, lx, lz) {
    const c = Math.cos(yaw), s = Math.sin(yaw);
    return [x + lx * c + lz * s, z - lx * s + lz * c];
  }

  _col(x, z, r, top) {
    this.cols.push(x, z, r, top);
  }

  _ex(ax, az, bx, bz, r) {
    this.excl.push(ax, az, bx, bz, r);
  }

  /** Lowest snow within radius r of (x, z) (8 directions + centre). */
  _low(x, z, r) {
    const hf = this.hf;
    let lo = hf.height(x, z);
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * TAU;
      lo = Math.min(lo, hf.height(x + Math.cos(a) * r, z + Math.sin(a) * r));
    }
    return lo;
  }

  /** Clear of the track's edge by `gap` over the piece's length (the track bends). */
  _offTrack(x, d, r, gap = 1) {
    const hf = this.hf;
    for (const dd of [-r, 0, r]) if (Math.abs(x - hf.centerX(d + dd)) < TRACK + r + gap) return false;
    return true;
  }

  /**
   * A spot in this chunk `uMin..uMax` m from the track centre, either side, for a piece of
   * radius r whose footprint drops at most maxDrop m. Fills and returns this._spot, or null.
   */
  _find(rng, d0, uMin, uMax, r, maxDrop, tries = 12) {
    const hf = this.hf;
    const L = this.L;
    for (let t = 0; t < tries; t++) {
      const d = d0 + r + 3 + rng() * (L - 2 * r - 6);
      const side = rng() < 0.5 ? -1 : 1;
      const x = hf.centerX(d) + side * (uMin + rng() * (uMax - uMin));
      const z = -d;
      if (Math.abs(x - hf.valleyX(d)) > EDGE - r) continue;
      if (!this._offTrack(x, d, r)) continue;
      if (hf.normal(x, z, this._n).y < 0.82) continue;
      if (hf.isKeepClear(x, d, r + 2) || this.obs._nearWall(x, z, r + 2)) continue;
      let lo = Infinity, hi = -Infinity;
      for (const [ox, oz] of [[0, 0], [r, r], [r, -r], [-r, r], [-r, -r]]) {
        const h = hf.height(x + ox, z + oz);
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
      if (hi - lo > maxDrop) continue;
      const s = this._spot;
      s.x = x; s.z = z; s.d = d; s.side = side; s.h = hf.height(x, z); s.lo = lo; s.hi = hi;
      return s;
    }
    return null;
  }

  /** Facing the track and uphill (toward a rider coming down), with a little jitter. */
  _face(side, rng) {
    return Math.atan2(-side * 0.55, 0.85) + (rng() - 0.5) * 0.4;
  }

  /** Track direction slope dx/dd at d. */
  _slope(d) {
    return (this.hf.centerX(d + 1) - this.hf.centerX(d - 1)) / 2;
  }

  // --- the ten landmarks -----------------------------------------------------------------

  _hut(rng, d0) {
    const f = this._find(rng, d0, TRACK + 9, TRACK + 30, 4.2, 3.2);
    if (!f) return false;
    const yaw = this._face(f.side, rng);
    const y = f.hi + 0.05;
    this._put('hut', f.x, y, f.z, yaw);
    this._put('hutGlow', f.x, y, f.z, yaw);
    for (const lx of [-1.5, 1.5]) this._col(...this._w(f.x, f.z, yaw, lx, 0), 3.0, y + 4.8);
    this._ex(f.x, f.z, f.x, f.z, 6);
    if (rng() < 0.5) {
      // A snowman out front, on the side away from the door path.
      const [sx, sz] = this._w(f.x, f.z, yaw, 3.9, 3.0);
      const sy = this._low(sx, sz, 0.8) - 0.1;
      this._put('snowman', sx, sy, sz, yaw + 0.35, 0, 0, 0.9);
      this._col(sx, sz, 0.8, sy + 2.9);
    }
    return true;
  }

  _chapel(rng, d0) {
    const f = this._find(rng, d0, TRACK + 14, TRACK + 40, 5, 3.4);
    if (!f) return false;
    const yaw = this._face(f.side, rng);
    const y = f.hi + 0.05;
    this._put('chapel', f.x, y, f.z, yaw);
    this._put('chapelGlow', f.x, y, f.z, yaw);
    this._col(...this._w(f.x, f.z, yaw, 0, -1.6), 2.6, y + 5.6);
    this._col(...this._w(f.x, f.z, yaw, 0, 2.4), 2.4, y + 11.5);
    this._ex(f.x, f.z, f.x, f.z, 7);
    return true;
  }

  _igloo(rng, d0) {
    const f = this._find(rng, d0, TRACK + 6, TRACK + 22, 3.2, 2.2);
    if (!f) return false;
    // Entrance on the low side (on a slope an uphill tunnel is buried), leaning toward the
    // track; the dome is snowed in on the uphill side instead.
    let yaw = 0;
    let best = Infinity;
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * TAU;
      const [mx, mz] = this._w(f.x, f.z, a, 0, 3.4);
      const score = this.hf.height(mx, mz) - 0.4 * Math.sin(a) * -f.side; // + toward the track
      if (score < best) {
        best = score;
        yaw = a;
      }
    }
    const [mx, mz] = this._w(f.x, f.z, yaw, 0, 3.4);
    const y = Math.min(this._low(f.x, f.z, 2.3), this.hf.height(mx, mz)) - 0.05;
    this._put('igloo', f.x, y, f.z, yaw);
    this._col(f.x, f.z, 2.3, y + 2.3);
    this._col(...this._w(f.x, f.z, yaw, 0, 2.7), 0.9, y + 1.7);
    this._ex(f.x, f.z, f.x, f.z, 4.5);
    return true;
  }

  _snowman(rng, d0) {
    const f = this._find(rng, d0, TRACK + 3, TRACK + 8, 1.2, 1.5);
    if (!f) return false;
    const yaw = Math.atan2(-f.side * 0.8, 0.6) + (rng() - 0.5) * 0.5;
    const y = this._low(f.x, f.z, 0.85) - 0.1;
    this._put('snowman', f.x, y, f.z, yaw);
    this._col(f.x, f.z, 0.85, y + 3.0);
    if (rng() < 0.4) {
      // A smaller one alongside.
      const [sx, sz] = this._w(f.x, f.z, yaw, 1.7 * -f.side, -0.4);
      const sy = this._low(sx, sz, 0.6) - 0.08;
      this._put('snowman', sx, sy, sz, yaw - 0.3, 0, 0, 0.68);
      this._col(sx, sz, 0.6, sy + 2.1);
    }
    this._ex(f.x, f.z, f.x, f.z, 3);
    return true;
  }

  _snowcat(rng, d0) {
    const f = this._find(rng, d0, TRACK + 3.5, TRACK + 8, 3.4, 2.6);
    if (!f) return false;
    const hf = this.hf;
    const yaw = Math.atan2(this._slope(f.d), -1) + (rng() < 0.5 ? Math.PI : 0) + (rng() - 0.5) * 0.3;
    // Sit on the slope: pitch from the ground under its front and back, roll from its sides.
    const [fx, fz] = this._w(f.x, f.z, yaw, 0, 2.8);
    const [bx, bz] = this._w(f.x, f.z, yaw, 0, -2.8);
    const [rx, rz] = this._w(f.x, f.z, yaw, 1.3, 0);
    const [lx, lz] = this._w(f.x, f.z, yaw, -1.3, 0);
    const hF = hf.height(fx, fz), hB = hf.height(bx, bz), hR = hf.height(rx, rz), hL = hf.height(lx, lz);
    const pitch = -Math.atan2(hF - hB, 5.6);
    const roll = Math.atan2(hR - hL, 2.6);
    const y = Math.min((hF + hB) / 2, (hR + hL) / 2) - 0.05;
    this._put('snowcat', f.x, y, f.z, yaw, pitch, roll);
    this._put('snowcatGlow', f.x, y, f.z, yaw, pitch, roll);
    for (const lz2 of [-1.6, 1.6]) this._col(...this._w(f.x, f.z, yaw, 0, lz2), 1.9, y + 3.9);
    this._ex(f.x, f.z, f.x, f.z, 4.5);
    return true;
  }

  _cairn(rng, d0) {
    const f = this._find(rng, d0, TRACK + 8, TRACK + 32, 4.5, 3.4); // poles reach 1.4 m into the snow
    if (!f) return false;
    const yaw = (rng() - 0.5) * 0.8; // flag lines across the valley: seen broadside
    const y = f.h - 0.15;
    this._put('cairn', f.x, y, f.z, yaw);
    this._col(f.x, f.z, 1.1, y + 4.4);
    for (const lx of [-5, 5]) this._col(...this._w(f.x, f.z, yaw, lx, 0), 0.35, y + 2.9);
    this._ex(...this._w(f.x, f.z, yaw, -5, 0), ...this._w(f.x, f.z, yaw, 5, 0), 1.6);
    this._ex(f.x, f.z, f.x, f.z, 2.5);
    return true;
  }

  _watchtower(rng, d0) {
    const f = this._find(rng, d0, TRACK + 8, TRACK + 30, 2.8, 2.5);
    if (!f) return false;
    const yaw = this._face(f.side, rng);
    const y = f.h;
    this._put('watchtower', f.x, y, f.z, yaw);
    this._col(f.x, f.z, 2.2, y + 10.6);
    this._ex(f.x, f.z, f.x, f.z, 4.5);
    return true;
  }

  /** Across the track, square to it, with ~9 m+ clear above the track under the span. */
  _arch(rng, d0) {
    const hf = this.hf;
    const R = ARCH.radius;
    for (let t = 0; t < 8; t++) {
      const d = d0 + 16 + rng() * (this.L - 32);
      const s = this._slope(d);
      const n = Math.hypot(1, s);
      const yaw = Math.atan2(-s, 1); // local x runs square across the track
      const cx = hf.centerX(d);
      const cz = -d;
      const ux = (R / n), uz = (R * s) / n;
      const lx = cx + ux, lz = cz + uz, rx = cx - ux, rz = cz - uz;
      const vx = hf.valleyX(d);
      if (Math.abs(lx - vx) > EDGE - 5 || Math.abs(rx - vx) > EDGE - 5) continue;
      const hL = hf.height(lx, lz), hR = hf.height(rx, rz), hC = hf.height(cx, cz);
      if (Math.abs(hL - hR) > 5) continue;
      const base = Math.min(hL, hR) - 0.4;
      if (base + ARCH.inner - hC < 9) continue;
      let clear = true;
      for (const dd of [-14, -7, 0, 7, 14]) if (hf.isKeepClear(hf.centerX(d + dd), d + dd, 8)) clear = false;
      if (!clear || this.obs._nearWall(lx, lz, ARCH.legR + 2) || this.obs._nearWall(rx, rz, ARCH.legR + 2)) continue;
      this._put('arch', cx, base, cz, yaw);
      const top = base + R + 3.5;
      this._col(lx, lz, ARCH.legR, top);
      this._col(rx, rz, ARCH.legR, top);
      this._ex(lx, lz, rx, rz, 5);
      return true;
    }
    return false;
  }

  _balloon(rng, d0) {
    const hf = this.hf;
    const d = d0 + 10 + rng() * (this.L - 20);
    const x = hf.valleyX(d) + (rng() * 2 - 1) * 65;
    const z = -d;
    const a = { type: 'balloon', id: 0, x, y: hf.height(x, z) + 32 + rng() * 30, z, yaw: rng() * TAU, s: 0.9 + rng() * 0.35, ph: rng() * TAU };
    a.id = this._put('balloon', x, a.y, z, a.yaw, 0, 0, a.s);
    this.anim[this._slot] = a; // drifts overhead: no collider, nothing kept clear
    return true;
  }

  /**
   * A short chairlift down the fall line beside the track: bottom and top terminals at
   * the chunk's ends, two towers between, both cables, chairs going round.
   */
  _lift(rng, d0) {
    const hf = this.hf;
    const dT = d0 + 7; // top terminal (uphill)
    const dB = d0 + this.L - 7; // bottom terminal
    const ds = [dB, dB + (dT - dB) / 3, dB + (2 * (dT - dB)) / 3, dT]; // bottom -> top
    const lift = (i) => (i === 0 || i === 3 ? LIFT.stationH : LIFT.towerH);
    for (let t = 0; t < 10; t++) {
      const side = rng() < 0.5 ? -1 : 1;
      const x = hf.centerX((dT + dB) / 2) + side * (TRACK + 14 + rng() * 22);
      let ok = true;
      for (let d = dT - 4; d <= dB + 4 && ok; d += 4) {
        if (Math.abs(x - hf.centerX(d)) < TRACK + 6 || Math.abs(x - hf.valleyX(d)) > EDGE - 6) ok = false;
      }
      const g = [];
      for (let i = 0; i < 4 && ok; i++) {
        const z = -ds[i];
        g.push(hf.height(x, z));
        if (hf.normal(x, z, this._n).y < 0.75 || hf.isKeepClear(x, ds[i], 5) || this.obs._nearWall(x, z, 4)) ok = false;
      }
      // Cables at least 3.8 m over the snow between supports (chairs hang 2.5 m).
      for (let i = 0; i < 3 && ok; i++) {
        const y0 = g[i] + lift(i), y1 = g[i + 1] + lift(i + 1);
        for (const f of [0.2, 0.4, 0.6, 0.8]) {
          const d = ds[i] + (ds[i + 1] - ds[i]) * f;
          const y = y0 + (y1 - y0) * f;
          const ground = Math.max(hf.height(x - LIFT.cableX, -d), hf.height(x + LIFT.cableX, -d));
          if (y - ground < 3.8) ok = false;
        }
      }
      if (!ok) continue;

      this._put('liftStation', x, g[0], -ds[0], 0);
      this._put('liftGlow', x, g[0], -ds[0], 0);
      this._put('liftStation', x, g[3], -ds[3], Math.PI);
      this._put('liftGlow', x, g[3], -ds[3], Math.PI);
      for (const i of [1, 2]) this._put('liftTower', x, g[i], -ds[i], 0);
      // Up on +x, down on -x. Points bottom -> top.
      const pts = ds.map((d, i) => [x, g[i] + lift(i), -d]);
      for (const cx of [LIFT.cableX, -LIFT.cableX]) {
        for (let i = 0; i < 3; i++) {
          this._a.set(pts[i][0] + cx, pts[i][1], pts[i][2]);
          this._p.set(pts[i + 1][0] + cx, pts[i + 1][1], pts[i + 1][2]);
          this._span('liftCable', this._a, this._p);
        }
      }
      // Chair loop: up the +x cable, across the top wheel, down the -x cable.
      const loop = [];
      for (let i = 0; i < 4; i++) loop.push(pts[i][0] + LIFT.cableX, pts[i][1], pts[i][2]);
      for (let i = 3; i >= 0; i--) loop.push(pts[i][0] - LIFT.cableX, pts[i][1], pts[i][2]);
      const seg = [];
      let total = 0;
      for (let i = 0; i < 7; i++) {
        const o = i * 3;
        const l = Math.hypot(loop[o + 3] - loop[o], loop[o + 4] - loop[o + 1], loop[o + 5] - loop[o + 2]);
        seg.push(l);
        total += l;
      }
      const a = { type: 'lift', loop, seg, total, ids: [], spacing: 0 };
      const nChairs = Math.min(this.kits.liftChair.per, Math.floor(total / CHAIR_SPACING));
      a.spacing = total / nChairs;
      for (let i = 0; i < nChairs; i++) a.ids.push(this._put('liftChair', x, 0, 0));
      this.anim[this._slot] = a;
      this._moveChairs(a, this.t);

      for (const i of [1, 2]) this._col(x, -ds[i], 0.6, g[i] + LIFT.towerH + 0.6);
      for (const [i, yaw] of [[0, 0], [3, Math.PI]]) {
        this._col(x, -ds[i], 2.4, g[i] + LIFT.stationH + 1.6);
        const [hx, hz] = this._w(x, -ds[i], yaw, 4.4, -1.0);
        this._col(hx, hz, 1.4, g[i] + 2.6);
        this._ex(hx, hz, hx, hz, 2.5);
      }
      this._ex(x, -ds[0], x, -ds[3], 4.5);
      return true;
    }
    return false;
  }

  // --- distance-gated specials (WORLD.landmarkUnlockD) -----------------------------------

  /**
   * Pitch and roll that sit a piece of half-length hz and half-width hx on the ground at
   * (x, z) turned by yaw, and the mean ground height under it. Fills and returns this._tilt.
   */
  _seat(x, z, yaw, hx, hz) {
    const hf = this.hf;
    const [fx, fz] = this._w(x, z, yaw, 0, hz);
    const [bx, bz] = this._w(x, z, yaw, 0, -hz);
    const [rx, rz] = this._w(x, z, yaw, hx, 0);
    const [lx, lz] = this._w(x, z, yaw, -hx, 0);
    const hF = hf.height(fx, fz), hB = hf.height(bx, bz), hR = hf.height(rx, rz), hL = hf.height(lx, lz);
    const t = this._tilt || (this._tilt = { pitch: 0, roll: 0, y: 0 });
    t.pitch = -Math.atan2(hF - hB, 2 * hz);
    t.roll = Math.atan2(hR - hL, 2 * hx);
    t.y = (hF + hB + hR + hL + hf.height(x, z)) / 5;
    return t;
  }

  /** Collider at local (lx, lz) of a piece at (x, z) turned by yaw. */
  _colAt(x, z, yaw, lx, lz, r, top) {
    const [cx, cz] = this._w(x, z, yaw, lx, lz);
    this._col(cx, cz, r, top);
  }

  /** From 1 km: an old bush plane, down for years, half under the snow. */
  _wreck(rng, d0) {
    const f = this._find(rng, d0, TRACK + 12, TRACK + 36, 7.5, 7.0); // tilts to the ground
    if (!f) return false;
    const yaw = rng() * TAU;
    const t = this._seat(f.x, f.z, yaw, 6, 6);
    const y = t.y - 0.2;
    this._put('wreck', f.x, y, f.z, yaw, t.pitch, t.roll);
    for (const lz of [0, 3, 6]) this._colAt(f.x, f.z, yaw, 0, lz, 1.5, y + 2.3);
    this._colAt(f.x, f.z, yaw, 1.6, -6.4, 1.5, y + 3.0);
    for (const lx of [-4, -7]) this._colAt(f.x, f.z, yaw, lx, 2.9, 1.1, y + 1.0);
    this._colAt(f.x, f.z, yaw, 6.2, -1.2, 1.9, y + 1.1);
    this._ex(f.x, f.z, f.x, f.z, 9.5);
    return true;
  }

  /** From 5 km: an observatory dome, slit open, with a lit annex and a radio mast. */
  _observatory(rng, d0) {
    const f = this._find(rng, d0, TRACK + 16, TRACK + 42, 5.5, 3.4);
    if (!f) return false;
    const yaw = this._face(f.side, rng);
    const y = f.hi + 0.05;
    this._put('observatory', f.x, y, f.z, yaw);
    this._put('observatoryGlow', f.x, y, f.z, yaw);
    this._col(f.x, f.z, 3.7, y + 7.0);
    this._colAt(f.x, f.z, yaw, -5.3, 0, 2.5, y + 3.4);
    this._ex(f.x, f.z, f.x, f.z, 9.5);
    return true;
  }

  /** From 10 km: mammoth bones being dug out of the snow. */
  _mammoth(rng, d0) {
    const f = this._find(rng, d0, TRACK + 9, TRACK + 32, 7.5, 6.5); // tilts to the ground
    if (!f) return false;
    const yaw = rng() * TAU;
    const t = this._seat(f.x, f.z, yaw, 4, 6);
    const y = t.y - 0.15;
    this._put('mammoth', f.x, y, f.z, yaw, t.pitch, t.roll);
    this._put('mammothGlow', f.x, y, f.z, yaw, t.pitch, t.roll);
    this._colAt(f.x, f.z, yaw, 0, 4.7, 1.5, y + 2.4);
    for (const lx of [-1.8, 1.8]) this._colAt(f.x, f.z, yaw, lx, 8.0, 0.9, y + 3.0);
    for (const lz of [1.0, -2.6]) this._colAt(f.x, f.z, yaw, 0, lz, 2.0, y + 2.5);
    this._colAt(f.x, f.z, yaw, -4.8, 3.2, 0.8, y + 0.9);
    this._ex(f.x, f.z, f.x, f.z, 9);
    return true;
  }

  /** From 15 km: a ring of standing stones with glowing runes. Rideable through. */
  _henge(rng, d0) {
    // Stones reach 2.5 m into the snow and the ring leans with the slope (half of it, so
    // the stones still stand nearly upright): it sits on fairly steep ground.
    const f = this._find(rng, d0, TRACK + 12, TRACK + 34, HENGE.radius + 1.5, 7.0);
    if (!f) return false;
    const yaw = this._face(f.side, rng);
    const t = this._seat(f.x, f.z, yaw, HENGE.radius, HENGE.radius);
    const pitch = t.pitch * 0.5, roll = t.roll * 0.5;
    const y = t.y - 0.1;
    this._put('henge', f.x, y, f.z, yaw, pitch, roll);
    this._put('hengeRunes', f.x, y, f.z, yaw, pitch, roll);
    for (let i = 0; i < HENGE.stones; i++) {
      const a = (i / HENGE.stones) * TAU;
      const [sx, sz] = this._w(f.x, f.z, yaw, Math.sin(a) * HENGE.radius, Math.cos(a) * HENGE.radius);
      this._col(sx, sz, 1.0, this.hf.height(sx, sz) + 3.5);
    }
    this._col(f.x, f.z, 1.6, y + 0.8);
    this._ex(f.x, f.z, f.x, f.z, HENGE.radius + 2.5);
    return true;
  }

  /** From 20 km: a crashed flying saucer at the end of the furrow it ploughed downhill. */
  _saucer(rng, d0) {
    const hf = this.hf;
    for (let tries = 0; tries < 4; tries++) {
      const f = this._find(rng, d0, TRACK + 12, TRACK + 38, 6, 4.0, 6);
      if (!f) return false;
      // Nose (+z) downhill along the track's direction, furrow (-z) uphill behind it.
      const yaw = Math.atan2(this._slope(f.d), -1) + (rng() - 0.5) * 0.5;
      let ok = true;
      for (let lz = -11; lz <= 5 && ok; lz += 2) {
        const [px, pz] = this._w(f.x, f.z, yaw, 0, lz);
        if (Math.abs(px - hf.centerX(-pz)) < TRACK + 5 || Math.abs(px - hf.valleyX(-pz)) > EDGE - 5) ok = false;
      }
      if (!ok) continue;
      const t = this._seat(f.x, f.z, yaw, 4, 4);
      const y = t.y - 0.1;
      this._put('saucer', f.x, y, f.z, yaw, t.pitch, t.roll);
      this._put('saucerLights', f.x, y, f.z, yaw, t.pitch, t.roll);
      this._col(f.x, f.z, 4.6, y + 1.9);
      this._colAt(f.x, f.z, yaw, 1.1, -4.6, 0.5, y + 2.4);
      const [ex, ez] = this._w(f.x, f.z, yaw, 0, -9);
      this._ex(f.x, f.z, ex, ez, 5);
      return true;
    }
    return false;
  }

  _moveChairs(a, t) {
    const m = this.kits.liftChair.mesh;
    const L = a.loop;
    for (let c = 0; c < a.ids.length; c++) {
      let s = (c * a.spacing + t * CHAIR_SPEED) % a.total;
      let i = 0;
      while (i < 6 && s > a.seg[i]) s -= a.seg[i++];
      const f = a.seg[i] > 0 ? s / a.seg[i] : 0;
      const o = i * 3;
      this._p.set(L[o] + (L[o + 3] - L[o]) * f, L[o + 1] + (L[o + 4] - L[o + 1]) * f, L[o + 2] + (L[o + 5] - L[o + 2]) * f);
      // Segments 0-2 go up (face uphill, +z), 3 is the turn at the top wheel, 4-6 come down.
      this._e.set(0, i < 3 ? 0 : i === 3 ? -f * Math.PI : Math.PI, 0);
      m.setMatrixAt(a.ids[c], this._m.compose(this._p, this._q.setFromEuler(this._e), this._s.setScalar(1)));
    }
    m.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    for (const kit of Object.values(this.kits)) {
      kit.mesh.removeFromParent();
      kit.mesh.geometry.dispose();
      kit.mesh.dispose();
    }
  }
}
