// Trees, shrubs and rocks: one InstancedMesh per prop shape, each with a fixed block of
// instance slots per terrain chunk slot. When the terrain recycles a chunk, its blocks
// are rewritten in place (no allocation). Unused instances are zero-scaled.
// Collision is circle vs circle in the xz plane, skipped when the rider is above the prop.
// It is soft: overlapping riders are pushed out (see Player.deflectOffProps), never stopped.
// Every visible prop registers a collider sized to its footprint.
// Rare landmarks (world/landmarks.js) are placed first in each chunk; props keep out of
// their footprint and their colliders join the chunk's list.
import * as THREE from 'three';
import { PHYS, WORLD } from '../config.js';
import { buildPineVariants, buildRockGeometry, buildShrubGeometry } from '../art/props.js';
import { lerp, smoothstep, TAU } from '../core/math.js';
import { mulberry32 } from '../core/rng.js';
import { Landmarks } from './landmarks.js';

const STRIDE = 4; // collider: x, z, radius, topY
const EDGE = WORLD.chunkWidth / 2 - 6; // keep props on the terrain mesh (around the valley centre)
const TRACK = WORLD.trackHalfWidth;
// normal.y of the steepest ground a rider can ride up (ride.js glances off anything steeper)
const WALL_NY = 1 / Math.hypot(1, PHYS.wallSlope);
const FLOOR = 48; // m: valley floor half-width at width 1 (heightfield.js); walls start beyond
const MAX_GROVES = 4;
// Pine variants: classic, tall, young. Share of the tree budget, and how likely each
// is to grow in a grove rather than alone. Tall pines anchor grove centres, young ones
// fringe the groves and stand alone in the open.
const SHARE = [0.45, 0.25, 0.3];
const IN_GROVE = [0.7, 0.9, 0.5];
const GROUND_KEYS = Object.keys(WORLD.grounds);
const G_ROCKY = GROUND_KEYS.indexOf('rocky');

export class Obstacles {
  constructor(scene, heightfield, quality, materials) {
    this.hf = heightfield;
    this.slots = quality.chunksBehind + 1 + quality.chunksAhead;
    this.L = WORLD.chunkLength;

    // Per-slot instance budgets.
    const t = quality.treesPerChunk;
    this.treePer = SHARE.map((s) => Math.round(t * s));
    this.rocksPer = quality.rocksPerChunk;
    this.outcropsPer = quality.outcropsPerChunk;
    this.shrubsPer = quality.shrubsPerChunk;

    this.pines = buildPineVariants(quality.propLod);
    this.rockGeo = buildRockGeometry('boulder');
    this.outcropGeo = buildRockGeometry('outcrop');
    this.shrubGeo = buildShrubGeometry();

    const inst = (geo, mat, n, shadow) => {
      const m = new THREE.InstancedMesh(geo, mat, Math.max(1, n));
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = shadow;
      m.receiveShadow = true;
      m.frustumCulled = false; // instances span the whole view; one draw call either way
      const white = new THREE.Color(1, 1, 1);
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < m.count; i++) {
        m.setColorAt(i, white);
        m.setMatrixAt(i, zero);
      }
      scene.add(m);
      return m;
    };
    this.trees = this.pines.map((p, v) => inst(p.geometry, materials.tree, this.slots * this.treePer[v], true));
    this.rocks = inst(this.rockGeo, materials.rock, this.slots * this.rocksPer, true);
    this.outcrops = inst(this.outcropGeo, materials.rock, this.slots * this.outcropsPer, true);
    this.shrubs = inst(this.shrubGeo, materials.tree, this.slots * this.shrubsPer, false);
    this.meshes = [...this.trees, this.rocks, this.outcrops, this.shrubs];

    const perSlot = t + this.rocksPer + this.outcropsPer + this.shrubsPer + 4 + 12; // + landmark colliders
    this.colliders = [];
    this.colliderCount = new Int32Array(this.slots);
    this.slotK = new Int32Array(this.slots).fill(-0x80000000);
    for (let s = 0; s < this.slots; s++) this.colliders.push(new Float32Array(perSlot * STRIDE));

    this.groves = new Float64Array(MAX_GROVES * 3); // d, u, radius
    this.gw = new Float32Array(GROUND_KEYS.length);
    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._e = new THREE.Euler();
    this._c = new THREE.Color();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this._n = new THREE.Vector3();

    this.landmarks = new Landmarks(scene, heightfield, this.slots, materials, this);
  }

  /**
   * True if wall-steep ground (a rock face the rider glances off) lies within r of
   * (x, z). A prop there can form a pocket with the face: the wall deflection turns the
   * rider into the prop, the prop pushes them back, and the contact flickers so the
   * wedge timer never fires. Keep such props away from face feet and tops.
   */
  _nearWall(x, z, r) {
    const n = this._n;
    return (
      this.hf.normal(x + r, z, n).y < WALL_NY ||
      this.hf.normal(x - r, z, n).y < WALL_NY ||
      this.hf.normal(x, z + r, n).y < WALL_NY ||
      this.hf.normal(x, z - r, n).y < WALL_NY
    );
  }

  _place(mesh, id, x, y, z, yaw, sx, sy, sz, tone, tiltX = 0, tiltZ = 0) {
    this._p.set(x, y, z);
    this._q.setFromEuler(this._e.set(tiltX, yaw, tiltZ));
    this._s.set(sx, sy, sz);
    mesh.setMatrixAt(id, this._m.compose(this._p, this._q, this._s));
    mesh.setColorAt(id, this._c.setRGB(tone, tone, tone));
  }

  _collider(n, x, z, r, top) {
    const col = this.colliders[this._slot];
    const o = n * STRIDE;
    col[o] = x;
    col[o + 1] = z;
    col[o + 2] = r;
    col[o + 3] = top;
    return n + 1;
  }

  populate(slot, k) {
    const hf = this.hf;
    const rng = mulberry32((hf.seed ^ Math.imul(k, 0x9e3779b1)) >>> 0);
    this._slot = slot;
    let n = 0;
    const L = this.L;
    const lm = this.landmarks;
    lm.populate(slot, k);
    for (let i = 0; i < lm.cols.length; i += 4) n = this._collider(n, lm.cols[i], lm.cols[i + 1], lm.cols[i + 2], lm.cols[i + 3]);
    const d0 = k * L;
    const dMid = d0 + L / 2;
    const Wm = hf.widthAt(dMid);
    hf.groundWeights(dMid, this.gw);
    const rocky = this.gw[G_ROCKY];
    // A few more props drift into the corridor with distance: something to weave around.
    const pCorr = lerp(0.06, 0.16, smoothstep(0, 3000, d0));

    // --- Groves: 2-4 clusters over the valley floor and walls, never on the track.
    // Centres are stored relative to the valley centre (d, offset, radius).
    const G = this.groves;
    const nG = 2 + Math.floor(rng() * 3);
    for (let g = 0; g < nG; g++) {
      const side = rng() < 0.5 ? -1 : 1;
      const gd = d0 + rng() * L;
      let off = side * Math.min(EDGE - 10, 12 + rng() * (Wm * 48 + 45));
      const toTrack = hf.valleyX(gd) + off - hf.centerX(gd);
      if (Math.abs(toTrack) < TRACK + 14) off += (toTrack < 0 ? -1 : 1) * (TRACK + 14 - Math.abs(toTrack));
      G[g * 3] = gd;
      G[g * 3 + 1] = Math.max(-EDGE, Math.min(EDGE, off));
      G[g * 3 + 2] = 7 + rng() * 11;
    }

    // --- Pines
    for (let v = 0; v < this.trees.length; v++) {
      const mesh = this.trees[v];
      const pine = this.pines[v];
      const per = this.treePer[v];
      for (let i = 0; i < per; i++) {
        const id = slot * per + i;
        // Three kinds of pine, at the map's rates: a few on the track itself (something
        // to weave around), rows lining the track edges (they make the bends readable at
        // speed), and the rest over the valley, mostly in groves.
        let d = d0 + rng() * L;
        let x, s;
        const kind = rng();
        const inCorr = kind < pCorr * hf.propsAt(d) && d > WORLD.safeStart;
        const side = rng() < 0.5 ? -1 : 1;
        const r1 = rng(), r2 = rng(), r3 = rng();
        if (inCorr) {
          x = hf.centerX(d) + (r1 * 2 - 1) * TRACK;
          s = 0.72 + r2 * 0.7;
        } else if (kind < 0.75) {
          x = hf.centerX(d) + side * (TRACK + 2.5 + r1 * 7 + (hf.ledgeSide(d) === side ? 4 : 0));
          // The rows are the bend cue: young pines here are grown up to classic height.
          s = (0.72 + r2 * 0.7) * (v === 2 ? 1.3 : 1);
        } else if (r1 < IN_GROVE[v]) {
          const g = Math.floor(r2 * nG) * 3;
          // Tall pines near the middle, young ones on the fringe.
          const f = v === 1 ? 0.65 * Math.sqrt(r3) : v === 2 ? 0.55 + 0.6 * r3 : Math.sqrt(r3);
          const a = rng() * TAU;
          d = G[g] + Math.sin(a) * f * G[g + 2] * 1.4;
          d = d < d0 ? d0 + (d0 - d) * 0.3 : d > d0 + L ? d0 + L - (d - d0 - L) * 0.3 : d;
          x = hf.valleyX(d) + G[g + 1] + Math.cos(a) * f * G[g + 2];
          s = v === 2 ? 0.7 + 0.35 * rng() : 0.78 + 0.5 * (1 - f) + 0.25 * rng();
        } else {
          x = hf.valleyX(d) + side * Math.min(EDGE, r2 * (hf.widthAt(d) * 48 + 50));
          s = 0.72 + rng() * 0.7;
        }
        const tx = hf.centerX(d);
        const vx = hf.valleyX(d);
        if (!inCorr && Math.abs(x - tx) < TRACK + 4) x = tx + (x < tx ? -1 : 1) * (TRACK + 4 + r1 * 6);
        x = Math.max(vx - EDGE, Math.min(vx + EDGE, x));
        const u = x - tx;
        const z = -d;
        const yaw = rng() * TAU;
        const sy = s * (0.88 + rng() * 0.3);
        const tone = 0.9 + rng() * 0.18;
        const cliff = hf.normal(x, z, this._n).y < 0.74 || this._nearWall(x, z, 2.5 + pine.footRadius * s * 0.5); // no pines on rock bands or at face feet
        if (cliff || hf.isKeepClear(x, d) || lm.blocks(x, z, pine.footRadius * s * 0.8) || (Math.abs(u) < 12 && d < WORLD.safeStart)) {
          mesh.setMatrixAt(id, this._zero);
          continue;
        }
        const y = hf.height(x, z) - 0.25;
        this._place(mesh, id, x, y, z, yaw, s, sy, s, tone);
        n = this._collider(n, x, z, 0.47 * pine.footRadius * s, y + pine.height * sy);
      }
    }

    // --- Shrubs: on the fringes of groves and along the piste edges (off the run).
    for (let i = 0; i < this.shrubsPer; i++) {
      const id = slot * this.shrubsPer + i;
      let d, x;
      if (rng() < 0.55) {
        const g = Math.floor(rng() * nG) * 3;
        const a = rng() * TAU;
        const f = 0.9 + 0.5 * rng();
        d = Math.min(d0 + L, Math.max(d0, G[g] + Math.sin(a) * f * G[g + 2] * 1.4));
        x = hf.valleyX(d) + G[g + 1] + Math.cos(a) * f * G[g + 2];
      } else {
        // Along the track edges, just outside the lining pines' row or between them.
        d = d0 + rng() * L;
        x = hf.centerX(d) + (rng() < 0.5 ? -1 : 1) * (TRACK + 3 + rng() * 14);
      }
      const tx = hf.centerX(d);
      const vx = hf.valleyX(d);
      if (Math.abs(x - tx) < TRACK + 3) x = tx + (x < tx ? -1 : 1) * (TRACK + 3);
      x = Math.max(vx - EDGE, Math.min(vx + EDGE, x));
      const z = -d;
      const s = 0.7 + rng() * 0.75;
      const yaw = rng() * TAU;
      const tone = 0.92 + rng() * 0.14;
      if (hf.normal(x, z, this._n).y < 0.68 || hf.isKeepClear(x, d) || this._nearWall(x, z, 2.5) || lm.blocks(x, z, 0.6 * s)) {
        this.shrubs.setMatrixAt(id, this._zero);
        continue;
      }
      const y = hf.height(x, z) - 0.12 * s;
      this._place(this.shrubs, id, x, y, z, yaw, s, s * (0.85 + rng() * 0.3), s, tone);
      // Top + 0.8 m: on a sloped bank a rider next to a shrub sits about level with its
      // top, so an exact top makes contact flicker on and off, which resets the wedge
      // timer (Player.deflectOffProps) and can pin the rider against a pine.
      n = this._collider(n, x, z, 0.5 * s, y + 0.85 * s + 0.8);
    }

    // --- Boulders: partly buried, often in clusters (a big one with smaller satellites).
    // Rocky ground has bigger ones.
    let pd = 0, pu = 0, ps = 0, prev = false;
    const big = 1 + 0.3 * rocky;
    for (let i = 0; i < this.rocksPer; i++) {
      const id = slot * this.rocksPer + i;
      let d, x, sx;
      if (prev && rng() < 0.5 + 0.2 * rocky) {
        const a = rng() * TAU;
        const dist = ps * (1.4 + rng() * 1.3);
        d = Math.min(d0 + L, Math.max(d0, pd + Math.sin(a) * dist));
        x = hf.valleyX(d) + pu + Math.cos(a) * dist;
        sx = ps * (0.35 + 0.35 * rng());
        prev = false; // one satellite generation: no runaway chains
        if (Math.abs(x - hf.centerX(d)) < TRACK + 1) {
          this.rocks.setMatrixAt(id, this._zero); // satellites never land on the track
          continue;
        }
      } else {
        // On the walls, or scattered over the floor (a few end up on the track).
        d = d0 + rng() * L;
        const W = hf.widthAt(d);
        const tx = hf.centerX(d);
        const vx = hf.valleyX(d);
        const onWall = rng() < 0.35;
        const r1 = rng();
        x = onWall ? vx + (r1 < 0.5 ? -1 : 1) * Math.min(EDGE, W * 44 + rng() * 50) : vx + (r1 * 2 - 1) * W * 50;
        if (!onWall && Math.abs(x - tx) < TRACK && rng() < 0.6) x = tx + (x > tx ? 1 : -1) * (TRACK + 2);
        sx = (0.6 + rng() * 1.2) * big;
        // Only boulders off the track seed a cluster: the line stays readable.
        prev = Math.abs(x - tx) > TRACK + 2;
        pd = d;
        pu = x - vx;
        ps = sx;
      }
      {
        const vx = hf.valleyX(d);
        x = Math.max(vx - EDGE, Math.min(vx + EDGE, x));
      }
      const u = x - hf.centerX(d);
      const z = -d;
      const sy = sx * (0.55 + rng() * 0.4);
      const sz = sx * (0.75 + rng() * 0.45);
      const yaw = rng() * TAU;
      const tone = 0.92 + rng() * 0.16;
      const tiltX = (rng() - 0.5) * 0.3;
      const tiltZ = (rng() - 0.5) * 0.3;
      if (hf.isKeepClear(x, d) || (Math.abs(u) < 14 && d < WORLD.safeStart) || this._nearWall(x, z, 2.5 + sx) || lm.blocks(x, z, sx)) {
        this.rocks.setMatrixAt(id, this._zero);
        if (ps === sx) prev = false;
        continue;
      }
      const y = hf.height(x, z) - sy * 0.42; // partly buried
      this._place(this.rocks, id, x, y, z, yaw, sx, sy, sz, tone, tiltX, tiltZ);
      n = this._collider(n, x, z, Math.max(sx, sz) * 0.8, y + sy * 0.85);
    }

    // --- Outcrops: craggy terracotta rock where the ground is already rock-coloured
    // (wall bands, spines), and on a cliff face below the lip.
    const lip = hf.nextCliff(d0);
    const faceHere = lip >= d0 - 6 && lip < d0 + L;
    for (let i = 0; i < this.outcropsPer; i++) {
      const id = slot * this.outcropsPer + i;
      const onFace = faceHere && i < 3;
      let ok = false, x = 0, z = 0, d = 0;
      const tries = onFace ? 12 : 3 + Math.round(3 * rocky);
      for (let t = 0; t < tries && !ok; t++) {
        let u;
        if (onFace) {
          // On the face itself, well below any flight path from the lip.
          d = lip - 2 + rng() * 9; // the lip wanders +-3.5 m across the valley
          u = (rng() * 2 - 1) * 55;
        } else {
          // On the valley walls (beyond the floor), never the floor's ledge faces.
          d = d0 + rng() * L;
          const w0 = Math.min(EDGE - 4, hf.widthAt(d) * FLOOR + 4);
          u = (rng() < 0.5 ? -1 : 1) * (w0 + rng() * (EDGE - w0));
        }
        x = hf.valleyX(d) + u;
        z = -d;
        const ny = hf.normal(x, z, this._n).y;
        ok = (onFace ? ny < 0.62 && d > lip + 0.5 : ny > 0.4 && ny < 0.76 && !hf.isKeepClear(x, d)) && !lm.blocks(x, z, 3);
      }
      if (!ok) {
        this.outcrops.setMatrixAt(id, this._zero);
        continue;
      }
      // The leaning, exposed face looks downhill; the uphill side is buried.
      const nn = this._n;
      const yaw = Math.atan2(-nn.z, nn.x);
      const sx = (onFace ? 2.6 : 2.0) + rng() * 2.2;
      const sy = sx * (0.6 + rng() * 0.35);
      const sz = sx * (0.7 + rng() * 0.4);
      const tone = 0.92 + rng() * 0.16;
      const y = hf.height(x, z) - sy * 0.45;
      if (onFace) {
        // Keep the crag's top well under anyone leaving the lip: compare with the ground
        // 4 m uphill (the run-in, or higher up the face), minus a 0.3 slope and 1.5 m.
        const du = x - hf.valleyX(d);
        const up = hf.height(hf.valleyX(d - 4) + du, -(d - 4));
        if (y + sy * 1.05 > up - 4 * 0.3 - 1.5) {
          this.outcrops.setMatrixAt(id, this._zero);
          continue;
        }
      }
      this._place(this.outcrops, id, x, y, z, yaw, sx, sy, sz, tone);
      n = this._collider(n, x, z, Math.max(sx, sz) * 0.8, y + sy * 1.05);
    }

    this.colliderCount[slot] = n;
    this.slotK[slot] = k;
    for (const m of this.meshes) {
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    }
  }

  /**
   * Pushes `pos` (Vector3) out of every prop it overlaps. Writes the summed push
   * direction (unit, xz) into `out` and returns true if anything was touched.
   */
  resolve(pos, r, out) {
    const k0 = Math.floor(-pos.z / this.L);
    let hit = false;
    out.x = 0;
    out.z = 0;
    for (let s = 0; s < this.slots; s++) {
      const dk = this.slotK[s] - k0;
      if (dk < -1 || dk > 1) continue;
      const col = this.colliders[s];
      const n = this.colliderCount[s];
      for (let i = 0; i < n; i++) {
        const o = i * STRIDE;
        const dx = pos.x - col[o];
        const dz = pos.z - col[o + 1];
        const rr = r + col[o + 2];
        const d2 = dx * dx + dz * dz;
        if (d2 >= rr * rr || pos.y >= col[o + 3]) continue;
        const d = Math.sqrt(d2) || 1e-4;
        const nx = dx / d;
        const nz = dz / d;
        pos.x += nx * (rr - d);
        pos.z += nz * (rr - d);
        out.x += nx;
        out.z += nz;
        hit = true;
      }
    }
    if (hit) {
      const l = Math.hypot(out.x, out.z) || 1;
      out.x /= l;
      out.z /= l;
    }
    return hit;
  }

  dispose() {
    this.landmarks.dispose();
    for (const m of this.meshes) {
      m.removeFromParent();
      m.dispose();
    }
    for (const p of this.pines) p.geometry.dispose();
    this.rockGeo.dispose();
    this.outcropGeo.dispose();
    this.shrubGeo.dispose();
  }
}
