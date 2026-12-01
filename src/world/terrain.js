// Endless terrain from a fixed ring of chunk meshes. Chunk k covers
// d in [k*L, (k+1)*L] and always lives in slot (k mod count), so recycling the
// rear chunk to the front is just "rewrite this slot's vertex buffers".
// No allocations after construction.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { PALETTE } from '../art/palette.js';
import { clamp, smoothstep } from '../core/math.js';
import { hash3 } from '../core/rng.js';

const C = (hex) => new THREE.Color(hex);
const COL = {
  lit: C(PALETTE.snowLit),
  groomed: C(PALETTE.snowGroomed),
  shade: C(PALETTE.snowShade),
  kicker: C(PALETTE.kicker),
  rock: C(PALETTE.rock),
};

export class Terrain {
  constructor(scene, heightfield, quality, materials, obstacles) {
    this.hf = heightfield;
    this.obstacles = obstacles;
    this.L = WORLD.chunkLength;
    this.W = WORLD.chunkWidth;
    this.nx = quality.terrainSegX;
    this.nz = quality.terrainSegZ;
    this.behind = quality.chunksBehind;
    this.count = quality.chunksBehind + 1 + quality.chunksAhead;

    const vx = this.nx + 1;
    const vz = this.nz + 1;
    this.vertsPerChunk = vx * vz;

    // Column x positions: dense in the middle (corridor + kickers), sparse on the far walls.
    this.xs = new Float32Array(vx + 2);
    for (let i = -1; i <= vx; i++) {
      const s = (i / this.nx) * 2 - 1;
      this.xs[i + 1] = (this.W / 2) * (0.35 * s + 0.65 * s * s * s);
    }

    // Shared index buffer for every chunk.
    const idx = new Uint32Array(this.nx * this.nz * 6);
    let p = 0;
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < this.nx; i++) {
        const a = j * vx + i;
        const b = a + 1;
        const c = a + vx;
        const d = c + 1;
        idx[p++] = a; idx[p++] = b; idx[p++] = c;
        idx[p++] = b; idx[p++] = d; idx[p++] = c;
      }
    }
    this.index = new THREE.BufferAttribute(idx, 1);

    // Height scratch grid with a 1-vertex border so normals are seamless across chunks.
    this.hgrid = new Float32Array((vx + 2) * (vz + 2));
    this.kgrid = new Float32Array((vx + 2) * (vz + 2));

    this.chunks = [];
    for (let s = 0; s < this.count; s++) {
      const geo = new THREE.BufferGeometry();
      geo.setIndex(this.index);
      const pos = new THREE.BufferAttribute(new Float32Array(this.vertsPerChunk * 3), 3);
      const nor = new THREE.BufferAttribute(new Float32Array(this.vertsPerChunk * 3), 3);
      const col = new THREE.BufferAttribute(new Float32Array(this.vertsPerChunk * 3), 3);
      pos.setUsage(THREE.DynamicDrawUsage);
      nor.setUsage(THREE.DynamicDrawUsage);
      col.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('position', pos);
      geo.setAttribute('normal', nor);
      geo.setAttribute('color', col);
      const mesh = new THREE.Mesh(geo, materials.terrain);
      mesh.receiveShadow = true;
      mesh.castShadow = quality.terrainCastShadow;
      scene.add(mesh);
      this.chunks.push({ mesh, geo, k: null, slot: s });
    }
    this._col = new THREE.Color();
    this.lastBuildMs = 0;
  }

  slotFor(k) {
    return ((k % this.count) + this.count) % this.count;
  }

  /** Rebuild every chunk around distance d (new run / new seed). */
  reset(d) {
    const first = Math.floor(d / this.L) - this.behind;
    for (let k = first; k < first + this.count; k++) this.build(this.chunks[this.slotFor(k)], k);
  }

  /** Recycle chunks that fell behind. At most `budget` rebuilds per frame to avoid hitches. */
  update(d, budget = 1) {
    const first = Math.floor(d / this.L) - this.behind;
    for (let k = first; k < first + this.count && budget > 0; k++) {
      const ch = this.chunks[this.slotFor(k)];
      if (ch.k !== k) {
        this.build(ch, k);
        budget--;
      }
    }
  }

  build(chunk, k) {
    const t0 = performance.now();
    const hf = this.hf;
    const { nx, nz, L, xs } = this;
    const vx = nx + 1;
    const gw = vx + 2;
    const dz = L / nz;
    const d0 = k * L;
    const H = this.hgrid;
    const K = this.kgrid;

    // 1) Sample heights once per vertex (plus border).
    for (let j = -1; j <= nz + 1; j++) {
      const z = -(d0 + j * dz);
      for (let i = -1; i <= vx; i++) {
        const g = (j + 1) * gw + (i + 1);
        H[g] = hf.height(xs[i + 1], z);
        K[g] = hf.kickerWeight;
      }
    }

    // 2) Write positions, normals (from the grid) and slope colours.
    const pos = chunk.geo.attributes.position.array;
    const nor = chunk.geo.attributes.normal.array;
    const col = chunk.geo.attributes.color.array;
    const c = this._col;
    let v = 0;
    for (let j = 0; j <= nz; j++) {
      const d = d0 + j * dz;
      const z = -d;
      const cx = hf.centerX(d);
      for (let i = 0; i < vx; i++) {
        const g = (j + 1) * gw + (i + 1);
        const x = xs[i + 1];
        const h = H[g];
        const gx = (H[g + 1] - H[g - 1]) / (xs[i + 2] - xs[i]);
        const gz = -(H[g + gw] - H[g - gw]) / (2 * dz); // dh/dz = -dh/dd
        let nxv = -gx, nyv = 1, nzv = -gz;
        const inv = 1 / Math.hypot(nxv, nyv, nzv);
        nxv *= inv; nyv *= inv; nzv *= inv;

        pos[v] = x; pos[v + 1] = h; pos[v + 2] = z;
        nor[v] = nxv; nor[v + 1] = nyv; nor[v + 2] = nzv;

        // Slope colouring: lit -> shade with steepness, rock on cliffs, groomed lane, kickers.
        const steep = Math.hypot(gx, gz);
        const u = Math.abs(x - cx);
        c.copy(COL.lit);
        c.lerp(COL.groomed, 0.6 * (1 - smoothstep(10, 22, u)));
        c.lerp(COL.shade, smoothstep(0.45, 1.0, steep));
        c.lerp(COL.rock, smoothstep(1.05, 1.5, steep) * 0.85);
        c.lerp(COL.kicker, clamp(K[g] * 3, 0, 1));
        const speck = 0.97 + 0.03 * hash3(17, i * 7 + k * 131, j);
        col[v] = c.r * speck; col[v + 1] = c.g * speck; col[v + 2] = c.b * speck;
        v += 3;
      }
    }
    const a = chunk.geo.attributes;
    a.position.needsUpdate = true;
    a.normal.needsUpdate = true;
    a.color.needsUpdate = true;
    chunk.geo.computeBoundingSphere();
    chunk.k = k;

    this.obstacles.populate(chunk.slot, k);
    this.lastBuildMs = performance.now() - t0;
  }

  dispose() {
    for (const ch of this.chunks) {
      ch.mesh.removeFromParent();
      ch.geo.dispose();
    }
  }
}
