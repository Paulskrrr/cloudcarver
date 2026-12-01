// Endless terrain from a fixed ring of chunk meshes. Chunk k covers
// d in [k*L, (k+1)*L] and always lives in slot (k mod count), so recycling the
// rear chunk to the front is just "rewrite this slot's vertex buffers".
// No allocations after construction.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { PALETTE } from '../art/palette.js';
import { clamp, smoothstep } from '../core/math.js';
import { valueNoise } from '../core/rng.js';

const C = (hex) => new THREE.Color(hex);
const COL = {
  lit: C(PALETTE.snowLit),
  shade: C(PALETTE.snowShade),
  cliff: C(PALETTE.rockCliff),
  slate: C(PALETTE.rockBoulder),
  ramp: C(PALETTE.coral),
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
    this.tgrid = new Float32Array((vx + 2) * (vz + 2));
    // Each row of vertices is centred on the valley (hf.valleyX), so the mesh bends
    // with it and the walls never run off its edge.
    this.cx = new Float64Array(vz + 2);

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
    this._rock = new THREE.Color();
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
    const TW = this.tgrid;

    const CX = this.cx;

    // 1) Sample heights once per vertex (plus border).
    for (let j = -1; j <= nz + 1; j++) {
      const z = -(d0 + j * dz);
      const cx = (CX[j + 1] = hf.valleyX(d0 + j * dz));
      for (let i = -1; i <= vx; i++) {
        const g = (j + 1) * gw + (i + 1);
        H[g] = hf.height(xs[i + 1] + cx, z);
        K[g] = hf.kickerWeight;
        TW[g] = hf.trackWeight;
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
      const cx = CX[j + 1];
      const dcx = (CX[j + 2] - CX[j]) / (2 * dz); // slope of the centreline
      for (let i = 0; i < vx; i++) {
        const g = (j + 1) * gw + (i + 1);
        const x = xs[i + 1] + cx;
        const h = H[g];
        const gx = (H[g + 1] - H[g - 1]) / (xs[i + 2] - xs[i]);
        // Neighbouring rows are offset by the centreline, so the row difference runs
        // along (dcx, 1): remove the lateral part to get dh/dd. dh/dz = -dh/dd.
        const gz = -((H[g + gw] - H[g - gw]) / (2 * dz) - gx * dcx);
        let nxv = -gx, nyv = 1, nzv = -gz;
        const inv = 1 / Math.hypot(nxv, nyv, nzv);
        nxv *= inv; nyv *= inv; nzv *= inv;

        pos[v] = x; pos[v + 1] = h; pos[v + 2] = z;
        nor[v] = nxv; nor[v + 1] = nyv; nor[v + 2] = nzv;

        // §4 colour from the world-space normal Y: cream snow on gentle ground,
        // periwinkle in steeper hollows, terracotta / slate-violet rock where normal.y < 0.65.
        // Kicker ramps blend to coral toward the lip (§4 park features).
        // The groomed track stays clean cream; the untracked snow either side is a
        // touch shaded, so the run reads as a ribbon you can follow through the bends.
        c.copy(COL.lit);
        c.lerp(COL.shade, Math.max(smoothstep(0.96, 0.74, nyv) * 0.75, 0.5 * (1 - TW[g])));
        const rock = smoothstep(0.72, 0.62, nyv);
        if (rock > 0) {
          const mixRock = smoothstep(-0.3, 0.3, valueNoise(this.hf.seed + 9, x / 45, d / 45));
          c.lerp(this._rock.copy(COL.cliff).lerp(COL.slate, mixRock), rock);
        }
        c.lerp(COL.ramp, clamp(K[g] * 1.6, 0, 1));
        col[v] = c.r; col[v + 1] = c.g; col[v + 2] = c.b;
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
