// Endless terrain from a fixed ring of chunk meshes. Chunk k covers
// d in [k*L, (k+1)*L] and always lives in slot (k mod count), so recycling the
// rear chunk to the front is just "rewrite this slot's vertex buffers".
// No allocations after construction.
//
// Columns: the valley itself (±W/2 around hf.valleyX, dense in the middle), then
// `terrainOuterCols` coarser columns on each side out over the hills beyond the rim
// (heightfield "outer land"), so flying over a wall shows land, not sky. The outer
// columns follow a layout: by default they reach just past the fog from the valley;
// when the rider flies far out to one side, that side's columns stretch out past them
// and bunch up around them. A layout change rebuilds every chunk at once (adjacent
// chunks must share a layout or their outer edges crack); hysteresis keeps it rare.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { PALETTE } from '../art/palette.js';
import { smoothstep } from '../core/math.js';
import { valueNoise } from '../core/rng.js';
import { Forest } from './forest.js';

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

const OUTER_SAMPLES = 256; // resolution of the outer-column placement
const OUTER_GROW = 0.12; // outer column spacing growth per m from the focus (0.22 left 40 m+ facets in view)
const FOLLOW_FROM = 150; // m past the rim before the outer columns start following the rider
const FOLLOW_STEP = 200; // m the rider must move from the focus before it re-centres
const SKIRT = 12; // m the seam skirts hang below a chunk's front and back edges
// Mountain shading (art/mountains.js) fades in over these distances from the valley
// centre, in width-scaled metres: past the floor's edge (48), up the walls and beyond.
const WILD = [50, 66];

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

    this.M = quality.terrainOuterCols;
    const vx = (this.vx = this.nx + 1 + 2 * this.M);
    const vz = this.nz + 1;
    // + two skirt rows (copies of the first and last row, hung SKIRT m lower): when the
    // outer layout changes, chunks are rebuilt a few per frame, and for those frames
    // neighbours disagree along their shared edge; the skirts fill that seam.
    this.vertsPerChunk = vx * vz + 2 * vx;
    this.gen = 0; // bumped on every layout change; chunks remember the gen they were built with
    this.fogFar = quality.fogFar;

    // Valley columns: dense in the middle (corridor + kickers), sparser up the walls.
    // Not too sparse: the wingsuit puts the walls right in front of the camera, so the
    // rim spacing is only ~4.7x the centre spacing (it was 7.6x).
    this.inner = new Float32Array(this.nx + 1);
    for (let i = 0; i <= this.nx; i++) {
      const s = (i / this.nx) * 2 - 1;
      this.inner[i] = (this.W / 2) * (0.45 * s + 0.55 * s * s * s);
    }
    this.rimSpacing = this.inner[this.nx] - this.inner[this.nx - 1];
    // Column x positions (from the valley centre) incl. a border column each side.
    this.xs = new Float32Array(vx + 2);
    this.outerL = new Float32Array(this.M);
    this.outerR = new Float32Array(this.M);
    this.cdf = new Float32Array(OUTER_SAMPLES + 1);
    this.layout = { extL: 0, focL: -1, extR: 0, focR: -1 };
    this.setLayout(this.defaultExt(), -1, this.defaultExt(), -1);

    // Shared index buffer for every chunk.
    const quadsX = vx - 1;
    const idx = new Uint32Array(quadsX * this.nz * 6);
    let p = 0;
    for (let j = 0; j < this.nz; j++) {
      for (let i = 0; i < quadsX; i++) {
        const a = j * vx + i;
        const b = a + 1;
        const c = a + vx;
        const d = c + 1;
        idx[p++] = a; idx[p++] = b; idx[p++] = c;
        idx[p++] = b; idx[p++] = d; idx[p++] = c;
      }
    }
    // Skirts, both windings (seen from either side of the seam).
    const s0 = vx * vz; // skirt under row 0
    const s1 = s0 + vx; // skirt under row nz
    const last = this.nz * vx;
    const skirt = new Uint32Array(quadsX * 2 * 12);
    let q = 0;
    for (const [top, bot] of [[0, s0], [last, s1]]) {
      for (let i = 0; i < quadsX; i++) {
        const a = top + i, b = a + 1, c = bot + i, d = c + 1;
        skirt[q++] = a; skirt[q++] = c; skirt[q++] = b; skirt[q++] = b; skirt[q++] = c; skirt[q++] = d;
        skirt[q++] = a; skirt[q++] = b; skirt[q++] = c; skirt[q++] = b; skirt[q++] = d; skirt[q++] = c;
      }
    }
    const all = new Uint32Array(idx.length + skirt.length);
    all.set(idx);
    all.set(skirt, idx.length);
    this.index = new THREE.BufferAttribute(all, 1);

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
      // x: mountain weight, y: baked hollow shade (both for art/mountains.js)
      const mtn = new THREE.BufferAttribute(new Float32Array(this.vertsPerChunk * 2), 2);
      mtn.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('aMtn', mtn);
      const mesh = new THREE.Mesh(geo, materials.terrain);
      mesh.receiveShadow = true;
      mesh.castShadow = quality.terrainCastShadow;
      scene.add(mesh);
      this.chunks.push({ mesh, geo, k: null, gen: -1, slot: s });
    }
    this.forest = new Forest(scene, heightfield, quality, materials);
    this.gw = new Float32Array(GROUND_KEYS.length);
    // Groomer "corduroy": bands parallel to the track, at least 4 columns per period
    // so they never alias (desktop 3.5 m, mobile 7 m: about one groomer pass).
    const mid = this.nx >> 1;
    const colSpacing = (this.inner[mid + 1] - this.inner[mid]) || 1;
    this.cordK = (2 * Math.PI) / Math.max(3.5, 4 * colSpacing);
    this.lastBuildMs = 0;
  }

  /** Outer reach beyond the rim with the rider in the valley: just past the fog. */
  defaultExt() {
    return this.fogFar + 120;
  }

  /**
   * Place the outer columns. Per side: ext = how far past the rim they reach, foc = the
   * rider's distance past the rim to bunch columns around (-1: none, bunch at the rim).
   * Column density ~ 1 / (s0 + OUTER_GROW * distance from the focus), normalised to exactly
   * M columns, so spacing starts near the valley's rim spacing and grows with distance.
   */
  setLayout(extL, focL, extR, focR) {
    const L = this.layout;
    L.extL = extL; L.focL = focL; L.extR = extR; L.focR = focR;
    this.outerCols(extL, focL, this.outerL);
    this.outerCols(extR, focR, this.outerR);
    const { M, nx, xs, inner } = this;
    const R = this.W / 2;
    // xs[1 .. vx]: left outer (far to near), valley, right outer (near to far).
    for (let i = 0; i < M; i++) xs[1 + i] = -R - this.outerL[M - 1 - i];
    for (let i = 0; i <= nx; i++) xs[1 + M + i] = inner[i];
    for (let i = 0; i < M; i++) xs[1 + M + nx + 1 + i] = R + this.outerR[i];
    const vx = this.vx;
    xs[0] = 2 * xs[1] - xs[2];
    xs[vx + 1] = 2 * xs[vx] - xs[vx - 1];
  }

  outerCols(ext, foc, out) {
    const M = out.length;
    if (!M) return;
    const cdf = this.cdf;
    const s0 = this.rimSpacing;
    const far = foc > this.fogFar; // rim out of sight: don't spend columns on it
    let acc = 0;
    cdf[0] = 0;
    for (let k = 1; k <= OUTER_SAMPLES; k++) {
      const e = (ext * (k - 0.5)) / OUTER_SAMPLES;
      const dist = foc < 0 ? e : far ? Math.abs(e - foc) : Math.min(e, Math.abs(e - foc));
      acc += ext / OUTER_SAMPLES / (s0 + OUTER_GROW * dist);
      cdf[k] = acc;
    }
    let k = 1;
    for (let i = 1; i <= M; i++) {
      const target = (acc * i) / M;
      while (k < OUTER_SAMPLES && cdf[k] < target) k++;
      const t = (target - cdf[k - 1]) / (cdf[k] - cdf[k - 1] || 1);
      out[i - 1] = (ext * (k - 1 + t)) / OUTER_SAMPLES;
    }
    out[M - 1] = ext;
  }

  /**
   * Outer layout wanted for a rider at lateral offset u from the valley centre. Only
   * changes when the rider has moved well away from the current focus (hysteresis).
   * Returns true if the layout changed.
   */
  follow(u) {
    if (!this.M) return false;
    const L = this.layout;
    const R = this.W / 2;
    const def = this.defaultExt();
    let changed = false;
    for (const side of [-1, 1]) {
      const past = side * u - R; // metres past this side's rim (negative: inside)
      const foc = side < 0 ? L.focL : L.focR;
      const ext = side < 0 ? L.extL : L.extR;
      let nf = foc;
      let ne = ext;
      if (past < FOLLOW_FROM) {
        if (foc >= 0 && past < FOLLOW_FROM - FOLLOW_STEP) { nf = -1; ne = def; } // back over the valley
      } else if (foc < 0 || Math.abs(past - foc) > FOLLOW_STEP) {
        nf = Math.round(past / FOLLOW_STEP) * FOLLOW_STEP;
        ne = Math.max(def, nf + this.fogFar + 120);
      }
      if (nf !== foc || ne !== ext) {
        if (side < 0) { L.focL = nf; L.extL = ne; } else { L.focR = nf; L.extR = ne; }
        changed = true;
      }
    }
    if (changed) {
      this.setLayout(L.extL, L.focL, L.extR, L.focR);
      this.gen++;
    }
    return changed;
  }

  slotFor(k) {
    return ((k % this.count) + this.count) % this.count;
  }

  /** Rebuild every chunk around distance d (new run / new seed). */
  reset(d) {
    if (this.M) this.setLayout(this.defaultExt(), -1, this.defaultExt(), -1);
    const first = Math.floor(d / this.L) - this.behind;
    for (let k = first; k < first + this.count; k++) this.build(this.chunks[this.slotFor(k)], k);
  }

  /**
   * Recycle chunks that fell behind (at most `budget` rebuilds per frame to avoid
   * hitches). x = the rider's x: far out to a side, the outer columns follow them.
   */
  update(d, x = null, budget = 1) {
    const first = Math.floor(d / this.L) - this.behind;
    if (x !== null) this.follow(x - this.hf.valleyX(d));
    // Nearest first: the rider's chunk, then alternately ahead and behind. Chunks that
    // are only stale for the layout get a couple of extra rebuilds per frame.
    const here = first + this.behind;
    let relayout = 2;
    // The range is lopsided (more chunks ahead than behind), so the alternation has to
    // run past `count` to reach the far end; offsets outside the range are skipped.
    for (let n = 0; n < 2 * this.count && (budget > 0 || relayout > 0); n++) {
      const k = here + (n & 1 ? (n + 1) >> 1 : -(n >> 1));
      if (k < first || k >= first + this.count) continue;
      const ch = this.chunks[this.slotFor(k)];
      if (ch.k !== k && budget > 0) {
        this.build(ch, k);
        budget--;
      } else if (ch.k === k && ch.gen !== this.gen && relayout > 0) {
        this.build(ch, k, false);
        relayout--;
      }
    }
  }

  /** Rebuild a slot for chunk k. props = false: same chunk, new outer layout (props unchanged). */
  build(chunk, k, props = true) {
    const t0 = performance.now();
    const hf = this.hf;
    const { nz, L, xs } = this;
    const vx = this.vx;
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

    const vz0 = (nz + 1) * vx; // first skirt vertex
    // 2) Write positions, normals (from the grid) and colours.
    const pos = chunk.geo.attributes.position.array;
    const nor = chunk.geo.attributes.normal.array;
    const col = chunk.geo.attributes.color.array;
    const mtn = chunk.geo.attributes.aMtn.array;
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
      const width = hf.widthAt(d);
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
        const m = (v / 3) * 2;
        mtn[m] = smoothstep(WILD[0], WILD[1], Math.abs(u) / width) * (kr > 0 ? 0 : 1);
        mtn[m + 1] = hollow;
        v += 3;
      }
    }
    // Skirts: rows 0 and nz again, SKIRT m lower, same normal and colour.
    for (const [row, sk] of [[0, vz0], [nz, vz0 + vx]]) {
      for (let i = 0; i < vx; i++) {
        const src = (row * vx + i) * 3;
        const dst = (sk + i) * 3;
        pos[dst] = pos[src]; pos[dst + 1] = pos[src + 1] - SKIRT; pos[dst + 2] = pos[src + 2];
        nor[dst] = nor[src]; nor[dst + 1] = nor[src + 1]; nor[dst + 2] = nor[src + 2];
        col[dst] = col[src]; col[dst + 1] = col[src + 1]; col[dst + 2] = col[src + 2];
        const ms = (src / 3) * 2, md = (dst / 3) * 2;
        mtn[md] = mtn[ms]; mtn[md + 1] = mtn[ms + 1];
      }
    }
    const a = chunk.geo.attributes;
    a.position.needsUpdate = true;
    a.normal.needsUpdate = true;
    a.color.needsUpdate = true;
    a.aMtn.needsUpdate = true;
    chunk.geo.computeBoundingSphere();
    chunk.k = k;
    chunk.gen = this.gen;

    if (props) {
      this.obstacles.populate(chunk.slot, k);
      this.forest.populate(chunk.slot, k);
    }
    this.lastBuildMs = performance.now() - t0;
  }

  dispose() {
    this.forest.dispose();
    for (const ch of this.chunks) {
      ch.mesh.removeFromParent();
      ch.geo.dispose();
    }
  }
}
