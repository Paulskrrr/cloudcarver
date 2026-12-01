// §5 snow puffs: instanced low-poly spheres (Icosahedron detail 1) from a fixed pool.
// This module is only the particle pool: motion and drawing. What spawns them, and
// when, lives in snowEffects.js. Opaque and matte, so no blending cost.
//
// A puff moves relative to the snow under it: each one carries the ground plane it was
// spawned on (floor height + two slopes) and integrates its height above that plane.
// Spray then follows the 17 deg slope and settles on it without any heightfield calls.
//
// Live puffs are kept packed at the front of the pool (a dead one is overwritten by the
// last live one), so only live puffs are drawn and an idle pool costs no draw call.
import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { clamp } from '../core/math.js';

// Per-puff floats.
const X = 0, Z = 1, FLOOR = 2, H = 3, VX = 4, VH = 5, VZ = 6, GX = 7, GZ = 8,
  SIZE = 9, LIFE = 10, AGE = 11, GRAV = 12, DRAG = 13, SQUASH = 14;
const STRIDE = 15;

const POP = 0.07; // s to swell from half to full size
const NEAR = 1.4; // m: puffs closer to the camera than this are not drawn...
const NEAR_FULL = 4.2; // ...and reach full size here, so spray never blots out the view

export class SnowPuffs {
  constructor(scene, quality, mats, camera) {
    const n = (this.n = quality.particles);
    this.camera = camera;
    this.d = new Float32Array(n * STRIDE);
    // Welding the icosphere shares its normals (it is smooth shaded anyway): 42
    // vertices to shade per puff instead of 240.
    const ico = new THREE.IcosahedronGeometry(1, 1);
    ico.deleteAttribute('uv');
    this.geometry = mergeVertices(ico);
    ico.dispose();
    this.mesh = new THREE.InstancedMesh(this.geometry, mats.puff, n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    this.reset();
  }

  reset() {
    this.count = 0;
    this.steal = 0; // next slot to overwrite when the pool is full
    this.mesh.count = 0;
  }

  /**
   * Start one puff at (x, floor + h, z), where `floor` is the snow height there and
   * (gx, gz) its slope dy/dx, dy/dz. Velocity is relative to that plane (vh = away
   * from the snow). `gravity` may be slightly negative for a soft rise. `delay` hides
   * the puff for that long first. `squash` flattens it vertically (1 = round).
   */
  spawn(x, floor, z, gx, gz, h, vx, vh, vz, size, life, gravity, drag, squash = 1, delay = 0) {
    let i;
    if (this.count < this.n) i = this.count++;
    else {
      i = this.steal;
      this.steal = (i + 1) % this.n;
    }
    const d = this.d;
    const o = i * STRIDE;
    d[o + X] = x; d[o + Z] = z; d[o + FLOOR] = floor; d[o + H] = h;
    d[o + VX] = vx; d[o + VH] = vh; d[o + VZ] = vz;
    d[o + GX] = gx; d[o + GZ] = gz;
    d[o + SIZE] = size; d[o + LIFE] = life; d[o + AGE] = -delay;
    d[o + GRAV] = gravity; d[o + DRAG] = drag; d[o + SQUASH] = squash;
  }

  update(dt) {
    const d = this.d;
    const m = this.mesh.instanceMatrix.array;
    const cam = this.camera.position;
    let i = 0;
    while (i < this.count) {
      const o = i * STRIDE;
      const age = (d[o + AGE] += dt);
      const life = d[o + LIFE];
      if (age >= life) {
        // Retire: move the last live puff into this slot and look at it next.
        const last = --this.count;
        if (i !== last) d.copyWithin(o, last * STRIDE, last * STRIDE + STRIDE);
        continue;
      }
      let s = 0;
      if (age > 0) {
        const keep = Math.exp(-d[o + DRAG] * dt);
        d[o + VX] *= keep;
        d[o + VZ] *= keep;
        d[o + VH] = d[o + VH] * keep - d[o + GRAV] * dt;
        const dx = d[o + VX] * dt;
        const dz = d[o + VZ] * dt;
        d[o + X] += dx;
        d[o + Z] += dz;
        d[o + FLOOR] += d[o + GX] * dx + d[o + GZ] * dz;
        d[o + H] += d[o + VH] * dt;

        // Scale: quick swell, then ease smoothly all the way down to 0 (§5).
        const u = age / life;
        const swell = age < POP ? 0.5 + (0.5 * age) / POP : 1;
        s = d[o + SIZE] * swell * (1 - u * u);

        // Settle on the snow: rest half sunk, and slide to a stop.
        // (A little proud of the plane: the drawn mesh is coarser than the real surface.)
        const rest = 0.05 + s * 0.4;
        if (d[o + H] < rest && d[o + VH] <= 0) {
          d[o + H] = rest;
          d[o + VH] = 0;
          const grip = Math.exp(-6 * dt);
          d[o + VX] *= grip;
          d[o + VZ] *= grip;
        }
      }
      const x = d[o + X];
      const y = d[o + FLOOR] + d[o + H];
      const z = d[o + Z];
      const near = Math.hypot(x - cam.x, y - cam.y, z - cam.z);
      s *= clamp((near - NEAR) / (NEAR_FULL - NEAR), 0, 1);

      // Instance matrix written directly (scale + translation).
      const e = i * 16;
      m[e] = s; m[e + 1] = 0; m[e + 2] = 0; m[e + 3] = 0;
      m[e + 4] = 0; m[e + 5] = s * d[o + SQUASH]; m[e + 6] = 0; m[e + 7] = 0;
      m[e + 8] = 0; m[e + 9] = 0; m[e + 10] = s; m[e + 11] = 0;
      m[e + 12] = x; m[e + 13] = y; m[e + 14] = z; m[e + 15] = 1;
      i++;
    }
    this.mesh.count = this.count;
    if (this.count) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
  }
}
