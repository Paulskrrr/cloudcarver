// Small pines in groves on the mountain sides, well off the riding area: they give the
// flanks their scale from the air. Scenery only (no colliders, no shadows), one
// InstancedMesh with a fixed block per terrain chunk slot, so one draw call and no
// allocation after construction.
import * as THREE from 'three';
import { WORLD } from '../config.js';
import { PALETTE } from '../art/palette.js';
import { hash3 } from '../core/rng.js';

const NEAR = 72; // width-scaled m from the valley centre: no grove closer than this
const REACH = 190; // m the groves spread out past NEAR
const GROVE = 8; // trees per grove
const SPREAD = 11; // m: grove radius
const MIN_UP = 0.8; // normal.y: only on ground gentle enough to hold trees

/** Three stacked six-sided cones, snow on the top of each: ~36 triangles. */
function farPine() {
  const pos = [];
  const col = [];
  const dark = new THREE.Color(PALETTE.pineDark).multiplyScalar(0.8);
  const light = new THREE.Color(PALETTE.pineDark);
  const snow = new THREE.Color(PALETTE.snowLit);
  const SEG = 6;
  const tri = (a, b, c, color) => {
    for (const p of [a, b, c]) {
      pos.push(p[0], p[1], p[2]);
      col.push(color.r, color.g, color.b);
    }
  };
  // [base y, radius, apex y, foliage]
  for (const [y0, r, y1, green] of [[0.3, 1.35, 2.5, dark], [1.5, 1.05, 3.6, light], [2.7, 0.75, 4.8, light]]) {
    const ym = y0 + (y1 - y0) * 0.55;
    const rm = r * 0.45;
    for (let s = 0; s < SEG; s++) {
      const a = (s / SEG) * Math.PI * 2;
      const b = ((s + 1) / SEG) * Math.PI * 2;
      const p0 = [Math.cos(a) * r, y0, Math.sin(a) * r];
      const p1 = [Math.cos(b) * r, y0, Math.sin(b) * r];
      const q0 = [Math.cos(a) * rm, ym, Math.sin(a) * rm];
      const q1 = [Math.cos(b) * rm, ym, Math.sin(b) * rm];
      tri(p0, q0, p1, green);
      tri(p1, q0, q1, green);
      tri(q0, [0, y1, 0], q1, snow);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.computeVertexNormals();
  return g;
}

export class Forest {
  constructor(scene, heightfield, quality, materials) {
    this.hf = heightfield;
    this.per = quality.forestPerChunk;
    const slots = quality.chunksBehind + 1 + quality.chunksAhead;
    this.mesh = new THREE.InstancedMesh(farPine(), materials.tree, slots * this.per);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.instanceMatrix.array.fill(0); // all hidden until a chunk fills its block
    scene.add(this.mesh);
    this._m = new THREE.Matrix4();
  }

  /** Plant chunk k's trees into its slot. Pure in (seed, k). */
  populate(slot, k) {
    const hf = this.hf;
    const L = WORLD.chunkLength;
    const seed = (hf.seed ^ 0x51f0a3) | 0;
    const m = this._m;
    const base = slot * this.per;
    for (let i = 0; i < this.per; i++) {
      const grove = (i / GROVE) | 0;
      const key = k * 1024 + grove;
      const side = grove & 1 ? 1 : -1;
      const gd = k * L + hash3(seed, key, 1) * L;
      const reach = hash3(seed, key, 2);
      const key2 = k * 1024 + i;
      const a = hash3(seed, key2, 3) * Math.PI * 2;
      const r = SPREAD * Math.sqrt(hash3(seed, key2, 4));
      const d = gd + Math.sin(a) * r * 1.4;
      const u = side * (NEAR * hf.widthAt(gd) + reach * reach * REACH) + Math.cos(a) * r;
      const x = hf.valleyX(d) + u;
      let s = 0;
      if (d > WORLD.safeStart && Math.abs(u) > NEAR * 0.92 * hf.widthAt(d)) {
        const h = hf.height(x, -d);
        const gx = hf.height(x + 1.5, -d) - h;
        const gz = hf.height(x, -d + 1.5) - h;
        const up = 1.5 / Math.hypot(gx, 1.5, gz);
        if (up > MIN_UP) {
          s = (0.75 + 0.7 * hash3(seed, key2, 5)) * (1 - 0.35 * (r / SPREAD));
          m.makeScale(s, s * (0.9 + 0.3 * hash3(seed, key2, 6)), s);
          m.setPosition(x, h - 0.5 * s, -d);
        }
      }
      if (s === 0) m.makeScale(0, 0, 0);
      this.mesh.setMatrixAt(base + i, m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.dispose();
  }
}
