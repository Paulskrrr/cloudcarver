// Endless terrain from a fixed ring of chunk meshes. Chunk k covers
// d in [k*L, (k+1)*L] and always lives in slot (k mod count), so recycling the
// rear chunk to the front is just "rewrite this slot's vertex buffers".
// No allocations after construction.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { PALETTE } from '../art/palette.js';
import { smoothstep } from '../core/math.js';
import { valueNoise } from '../core/rng.js';

const C = (hex) => new THREE.Color(hex);
const COL = {
  lit: C(PALETTE.snowLit),
  shade: C(PALETTE.snowShade),
  cliff: C(PALETTE.rockCliff),
  slate: C(PALETTE.rockBoulder),
  ramp: C(PALETTE.coral),
};
// "Dirty snow" between snow and rock: periwinkle pulled toward slate, so a snow/rock
// edge passes through cool shadow instead of a muddy pink lerp.
const SCREE = COL.shade.clone().lerp(COL.slate, 0.45);

const GROUND_KEYS = Object.keys(WORLD.grounds);
const G_GROOMED = GROUND_KEYS.indexOf('groomed');
const G_POWDER = GROUND_KEYS.indexOf('powder');
const G_MOGULS = GROUND_KEYS.indexOf('moguls');
const G_ROCKY = GROUND_KEYS.indexOf('rocky');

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
    this.gw = new Float32Array(GROUND_KEYS.length);
    // Groomer "corduroy": bands parallel to the track, at least 4 columns per period
    // so they never alias (desktop 3.5 m, mobile 7 m: about one groomer pass).
    const colSpacing = (this.xs[vx >> 1] - this.xs[(vx >> 1) - 1]) || 1;
    this.cordK = (2 * Math.PI) / Math.max(3.5, 4 * colSpacing);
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
    const stride = vx + 2;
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
        const g = (j + 1) * stride + (i + 1);
        H[g] = hf.height(xs[i + 1] + cx, z);
        K[g] = hf.kickerWeight;
        TW[g] = hf.trackWeight;
      }
    }

    // 2) Write positions, normals (from the grid) and colours.
    const pos = chunk.geo.attributes.position.array;
    const nor = chunk.geo.attributes.normal.array;
    const col = chunk.geo.attributes.color.array;
    const seed = hf.seed;
    const gw = this.gw;
    const cordK = this.cordK;
    let v = 0;
    for (let j = 0; j <= nz; j++) {
      const d = d0 + j * dz;
      const z = -d;
      const cx = CX[j + 1];
      const dcx = (CX[j + 2] - CX[j]) / (2 * dz); // slope of the centreline
      hf.groundWeights(d, gw);
      const groomed = gw[G_GROOMED];
      const powder = gw[G_POWDER];
      const moguls = gw[G_MOGULS];
      const rocky = gw[G_ROCKY];
      const tx = hf.centerX(d); // the track (zig-zags across the valley floor)
      // Ambient-occlusion strength per ground: powder is pillowy (soft hollows), moguls
      // get the deepest troughs so the bumps read at speed.
      const aoK = 2.6 + 1.6 * moguls - 0.8 * powder;
      for (let i = 0; i < vx; i++) {
        const g = (j + 1) * stride + (i + 1);
        const u = xs[i + 1];
        const x = u + cx;
        const h = H[g];
        const dxl = xs[i + 1] - xs[i];
        const dxr = xs[i + 2] - xs[i + 1];
        const gx = (H[g + 1] - H[g - 1]) / (dxl + dxr);
        // Neighbouring rows are offset by the centreline, so the row difference runs
        // along (dcx, 1): remove the lateral part to get dh/dd. dh/dz = -dh/dd.
        const gz = -((H[g + stride] - H[g - stride]) / (2 * dz) - gx * dcx);
        let nxv = -gx, nyv = 1, nzv = -gz;
        const inv = 1 / Math.hypot(nxv, nyv, nzv);
        nxv *= inv; nyv *= inv; nzv *= inv;
        const track = TW[g];
        // Groomed corduroy: bands parallel to the track (constant offset from its centre,
        // so they follow the bends). Shading only: the normal tilts a little across the
        // track, so the bands catch the low sun like groomer passes (physics reads the
        // heightfield, not this).
        const cord = groomed > 0 && track > 0 ? groomed * track * (1 - K[g]) * Math.sin((x - tx) * cordK) : 0;
        const tilt = 0.07 * cord;

        pos[v] = x; pos[v + 1] = h; pos[v + 2] = z;
        nor[v] = nxv + tilt; nor[v + 1] = nyv; nor[v + 2] = nzv;

        // Curvature (Laplacian, 1/m), sampled across at the row's own u so the gully's
        // long fall-line slope doesn't count. > 0 in hollows, < 0 on crests.
        const cav =
          ((H[g + 1] - h) / dxr - (h - H[g - 1]) / dxl) / (0.5 * (dxl + dxr)) +
          (H[g + stride] + H[g - stride] - 2 * h) / (dz * dz);
        const hollow = cav > 0 ? Math.min(0.42, cav * aoK) : 0;
        const crest = cav < 0 ? Math.min(1, -cav * 6) : 0;

        // §4 colour from the world-space normal Y: cream snow on gentle ground,
        // periwinkle in steeper hollows, terracotta / slate-violet rock where normal.y < 0.65.
        // The groomed track stays clean cream; the untracked snow either side is shaded
        // toward periwinkle, so the run reads as a ribbon you can follow through the
        // bends (playtests needed this contrast: keep it).
        let shade = smoothstep(0.96, 0.74, nyv) * (0.75 - 0.18 * powder) * (1 - 0.5 * crest);
        shade = Math.max(shade, 0.5 * (1 - track));
        shade += hollow; // baked AO: hollows, mogul troughs, ripple troughs, wall creases
        if (cord > 0) shade += 0.16 * cord; // faint periwinkle on alternate corduroy bands
        shade = shade > 0.9 ? 0.9 : shade;
        let r = COL.lit.r + (COL.shade.r - COL.lit.r) * shade;
        let gg = COL.lit.g + (COL.shade.g - COL.lit.g) * shade;
        let b = COL.lit.b + (COL.shade.b - COL.lit.b) * shade;

        if (nyv < 0.84) {
          // Ragged snow line: the rock threshold wanders with a little noise, so bands
          // break up into ledges instead of tracing a contour.
          const jag = 0.04 * valueNoise(seed + 13, x / 15, d / 15);
          const ny = nyv + jag;
          const scree = smoothstep(0.8, 0.71, ny) * (0.3 + 0.3 * rocky);
          r += (SCREE.r - r) * scree;
          gg += (SCREE.g - gg) * scree;
          b += (SCREE.b - b) * scree;
          const rock = smoothstep(0.72, 0.63, ny);
          if (rock > 0) {
            // Terracotta / slate-violet patches, layered into soft strata by height.
            const mixRock = smoothstep(-0.3, 0.3, valueNoise(seed + 9, x / 45, d / 45));
            let rr = COL.cliff.r + (COL.slate.r - COL.cliff.r) * mixRock;
            let rg = COL.cliff.g + (COL.slate.g - COL.cliff.g) * mixRock;
            let rb = COL.cliff.b + (COL.slate.b - COL.cliff.b) * mixRock;
            // Strata period 2.6 m of height; faded out where a vertex step spans too
            // much height to resolve it (coarse far walls), or it aliases into streaks.
            const dhv = Math.abs(gx) * (dxl + dxr) * 0.5 + Math.abs(gz) * dz;
            const strataAmp = 1 - smoothstep(0.6, 1.2, dhv);
            const strata = strataAmp > 0 ? strataAmp * Math.sin(h * 2.4 + 1.3 * Math.sin(x * 0.11 + d * 0.05)) : 0;
            if (strata > 0) {
              const t = strata * 0.16; // pale dusty layers
              rr += (COL.lit.r - rr) * t; rg += (COL.lit.g - rg) * t; rb += (COL.lit.b - rb) * t;
            } else {
              const t = -strata * 0.22; // deeper slate layers
              rr += (COL.slate.r - rr) * t; rg += (COL.slate.g - rg) * t; rb += (COL.slate.b - rb) * t;
            }
            // Crevices on the rock stay darker too (the same AO, a little stronger).
            const ao = 1 - hollow * 0.5;
            r += (rr * ao - r) * rock;
            gg += (rg * ao - gg) * rock;
            b += (rb * ao - b) * rock;
          }
        }
        // Kicker ramps blend to coral toward the lip (§4 park features).
        const kr = K[g] * 1.6;
        if (kr > 0) {
          const t = kr > 1 ? 1 : kr;
          r += (COL.ramp.r - r) * t; gg += (COL.ramp.g - gg) * t; b += (COL.ramp.b - b) * t;
        }
        col[v] = r; col[v + 1] = gg; col[v + 2] = b;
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
