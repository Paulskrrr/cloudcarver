// Trees and rocks: two InstancedMeshes, with a fixed block of instance slots per
// terrain chunk slot. When the terrain recycles a chunk, its block is rewritten.
// Collision is circle vs circle in the xz plane, skipped when the rider is above the prop.
// It is soft: overlapping riders are pushed out (see Player.deflectOffProps), never stopped.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { PALETTE } from '../art/palette.js';
import { buildRockGeometry, buildTreeGeometry } from '../art/props.js';
import { lerp, smoothstep } from '../core/math.js';
import { mulberry32 } from '../core/rng.js';

const STRIDE = 4; // collider: x, z, radius, topY
const EDGE = WORLD.chunkWidth / 2 - 6; // keep props on the terrain mesh (around the valley centre)
const TRACK = WORLD.trackHalfWidth;

export class Obstacles {
  constructor(scene, heightfield, quality, materials) {
    this.hf = heightfield;
    this.slots = quality.chunksBehind + 1 + quality.chunksAhead;
    this.treesPer = quality.treesPerChunk;
    this.rocksPer = quality.rocksPerChunk;
    this.L = WORLD.chunkLength;

    this.treeGeo = buildTreeGeometry();
    this.rockGeo = buildRockGeometry();

    this.trees = new THREE.InstancedMesh(this.treeGeo, materials.tree, this.slots * this.treesPer);
    this.rocks = new THREE.InstancedMesh(this.rockGeo, materials.rock, this.slots * this.rocksPer);
    for (const m of [this.trees, this.rocks]) {
      m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false; // instances span the whole view; one draw call either way
      scene.add(m);
    }
    // Initialise instanceColor buffers
    const white = new THREE.Color(1, 1, 1);
    for (let i = 0; i < this.trees.count; i++) this.trees.setColorAt(i, white);
    for (let i = 0; i < this.rocks.count; i++) this.rocks.setColorAt(i, white);

    this.colliders = [];
    this.colliderCount = new Int32Array(this.slots);
    this.slotK = new Int32Array(this.slots).fill(-0x80000000);
    for (let s = 0; s < this.slots; s++) this.colliders.push(new Float32Array((this.treesPer + this.rocksPer) * STRIDE));

    this._m = new THREE.Matrix4();
    this._q = new THREE.Quaternion();
    this._p = new THREE.Vector3();
    this._s = new THREE.Vector3();
    this._e = new THREE.Euler();
    this._c = new THREE.Color();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
    this._rockBase = new THREE.Color(PALETTE.rockBoulder);
    this._n = new THREE.Vector3();
  }

  populate(slot, k) {
    const hf = this.hf;
    const rng = mulberry32((hf.seed ^ Math.imul(k, 0x9e3779b1)) >>> 0);
    const col = this.colliders[slot];
    let n = 0;
    const d0 = k * this.L;
    // A few more props drift into the corridor with distance: something to weave around.
    const pCorr = lerp(0.06, 0.16, smoothstep(0, 3000, d0));

    for (let i = 0; i < this.treesPer; i++) {
      const id = slot * this.treesPer + i;
      const d = d0 + rng() * this.L;
      // Three kinds of pine: a few on the track itself (something to weave around),
      // rows lining the track edges (they make the bends readable at speed), and the
      // rest scattered over the valley floor and walls. Sections scale the density.
      const W = hf.widthAt(d);
      const tx = hf.centerX(d);
      const vx = hf.valleyX(d);
      const kind = rng();
      const inCorr = kind < pCorr * hf.propsAt(d) && d > WORLD.safeStart;
      const side = rng() < 0.5 ? -1 : 1;
      const r1 = rng();
      let x;
      if (inCorr) x = tx + (r1 * 2 - 1) * TRACK;
      else if (kind < 0.75) x = tx + side * (TRACK + 2.5 + r1 * 7 + (hf.ledgeSide(d) === side ? 4 : 0)); // lining the track
      else x = vx + side * Math.min(EDGE, r1 * (W * 48 + 50));
      if (!inCorr && Math.abs(x - tx) < TRACK + 4) x = tx + side * (TRACK + 4 + r1 * 6);
      x = Math.max(vx - EDGE, Math.min(vx + EDGE, x));
      const u = x - tx;
      const z = -d;
      const s = 0.75 + rng() * 0.8;
      const yaw = rng() * Math.PI * 2;
      const shade = 0.9 + rng() * 0.2;
      const cliff = hf.normal(x, z, this._n).y < 0.74; // no pines on rock bands
      if (cliff || hf.isKeepClear(x, d) || (Math.abs(u) < 12 && d < WORLD.safeStart)) {
        this.trees.setMatrixAt(id, this._zero);
        continue;
      }
      const y = hf.height(x, z) - 0.25;
      this._p.set(x, y, z);
      this._q.setFromEuler(this._e.set(0, yaw, 0));
      this._s.set(s, s * (0.9 + rng() * 0.3), s);
      this.trees.setMatrixAt(id, this._m.compose(this._p, this._q, this._s));
      this.trees.setColorAt(id, this._c.setRGB(shade, shade, shade));
      col[n * STRIDE] = x;
      col[n * STRIDE + 1] = z;
      col[n * STRIDE + 2] = 0.75 * s;
      col[n * STRIDE + 3] = y + 4.6 * this._s.y;
      n++;
    }

    for (let i = 0; i < this.rocksPer; i++) {
      const id = slot * this.rocksPer + i;
      const d = d0 + rng() * this.L;
      const W = hf.widthAt(d);
      const tx = hf.centerX(d);
      const vx = hf.valleyX(d);
      const onWall = rng() < 0.35;
      const r1 = rng();
      // Boulders: on the walls, or scattered over the floor (a few end up on the track).
      let x = onWall ? vx + (r1 < 0.5 ? -1 : 1) * Math.min(EDGE, W * 44 + rng() * 50) : vx + (r1 * 2 - 1) * W * 50;
      if (!onWall && Math.abs(x - tx) < TRACK && rng() < 0.6) x = tx + (x > tx ? 1 : -1) * (TRACK + 2);
      x = Math.max(vx - EDGE, Math.min(vx + EDGE, x));
      const u = x - tx;
      const z = -d;
      const sx = 0.6 + rng() * 1.2;
      const sy = sx * (0.5 + rng() * 0.4);
      const sz = sx * (0.7 + rng() * 0.5);
      const yaw = rng() * Math.PI * 2;
      const tone = 0.88 + rng() * 0.24;
      if (hf.isKeepClear(x, d) || (Math.abs(u) < 14 && d < WORLD.safeStart)) {
        this.rocks.setMatrixAt(id, this._zero);
        continue;
      }
      const y = hf.height(x, z) - sy * 0.3;
      this._p.set(x, y, z);
      this._q.setFromEuler(this._e.set(rng() * 0.3, yaw, rng() * 0.3));
      this._s.set(sx, sy, sz);
      this.rocks.setMatrixAt(id, this._m.compose(this._p, this._q, this._s));
      this.rocks.setColorAt(id, this._c.copy(this._rockBase).multiplyScalar(tone));
      col[n * STRIDE] = x;
      col[n * STRIDE + 1] = z;
      col[n * STRIDE + 2] = Math.max(sx, sz) * 0.8;
      col[n * STRIDE + 3] = y + sy * 0.85;
      n++;
    }

    this.colliderCount[slot] = n;
    this.slotK[slot] = k;
    this.trees.instanceMatrix.needsUpdate = true;
    this.rocks.instanceMatrix.needsUpdate = true;
    this.trees.instanceColor.needsUpdate = true;
    this.rocks.instanceColor.needsUpdate = true;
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
    this.trees.removeFromParent();
    this.rocks.removeFromParent();
    this.trees.dispose();
    this.rocks.dispose();
    this.treeGeo.dispose();
    this.rockGeo.dispose();
  }
}

