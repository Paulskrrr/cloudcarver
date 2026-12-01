// §5 snow puffs: instanced low-poly spheres (Icosahedron detail 1) from a fixed pool.
// Spawned on hard carves, landings, ollies and prop bumps; they fly outward and scale
// down to 0. Opaque and matte, so no blending cost.
import * as THREE from 'three';

export class SnowPuffs {
  constructor(scene, quality, mats) {
    const n = (this.n = quality.particles);
    this.p = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n).fill(1);
    this.size = new Float32Array(n);
    this.geometry = new THREE.IcosahedronGeometry(1, 1);
    this.mesh = new THREE.InstancedMesh(this.geometry, mats.puff, n);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = false;
    scene.add(this.mesh);
    this.m = this.mesh.instanceMatrix.array;
    this.next = 0;
    this.carry = 0;
    this.reset();
  }

  reset() {
    this.life.fill(0);
    this.m.fill(0); // scale 0 = hidden
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  spawn(x, y, z, vx, vy, vz, size, life) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    const o = i * 3;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z;
    this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.life[i] = this.maxLife[i] = life;
    this.size[i] = size;
  }

  burst(ps, count, power) {
    const p = ps.position;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = power * (0.4 + Math.random() * 0.8);
      this.spawn(
        p.x, p.y + 0.15, p.z,
        Math.cos(a) * s + ps.velocity.x * 0.3,
        power * (0.4 + Math.random() * 0.6),
        Math.sin(a) * s + ps.velocity.z * 0.3,
        0.1 + Math.random() * 0.12,
        0.5 + Math.random() * 0.4,
      );
    }
  }

  update(dt, ps) {
    const ev = ps.events;
    if (ev.landed) this.burst(ps, Math.min(30, 8 + ev.landImpact * 2.5), 1.6 + ev.landImpact * 0.22);
    if (ev.ollie) this.burst(ps, 6, 1.2);
    if (ev.bumped && Math.random() < 0.3) this.burst(ps, 3, 1.5);

    // Spray from the board edge on hard carves (§5: not on straight running).
    if (ps.state === 'ride') {
      const hard = Math.max(0, Math.abs(ps.steer) - 0.3) / 0.7;
      this.carry += hard * ps.speedFrac * 70 * dt;
      const side = ps.steer >= 0 ? -1 : 1; // spray to the outside of the turn
      const cx = Math.cos(ps.heading), cz = Math.sin(ps.heading);
      const fx = Math.sin(ps.heading), fz = -Math.cos(ps.heading);
      while (this.carry >= 1) {
        this.carry -= 1;
        const sp = 1.5 + Math.random() * 2.5;
        this.spawn(
          ps.position.x - fx * 0.5 + side * cx * 0.2,
          ps.position.y + 0.1,
          ps.position.z - fz * 0.5 + side * cz * 0.2,
          ps.velocity.x * 0.55 + side * cx * sp + (Math.random() - 0.5),
          0.8 + Math.random() * 1.6,
          ps.velocity.z * 0.55 + side * cz * sp + (Math.random() - 0.5),
          0.06 + Math.random() * 0.1,
          0.35 + Math.random() * 0.3,
        );
      }
    } else this.carry = 0;

    // Integrate and write instance matrices directly (uniform scale + translation).
    const drag = Math.exp(-2.5 * dt);
    const m = this.m;
    let last = -1;
    for (let i = 0; i < this.n; i++) {
      const e = i * 16;
      if (this.life[i] <= 0) {
        if (m[e] !== 0) { m[e] = m[e + 5] = m[e + 10] = 0; }
        continue;
      }
      this.life[i] -= dt;
      const o = i * 3;
      this.v[o] *= drag; this.v[o + 2] *= drag;
      this.v[o + 1] = this.v[o + 1] * drag - 4 * dt;
      this.p[o] += this.v[o] * dt;
      this.p[o + 1] += this.v[o + 1] * dt;
      this.p[o + 2] += this.v[o + 2] * dt;
      const t = Math.max(this.life[i], 0) / this.maxLife[i]; // 1 -> 0
      const s = this.size[i] * Math.sqrt(t); // shrink smoothly to 0
      m[e] = s; m[e + 1] = 0; m[e + 2] = 0; m[e + 3] = 0;
      m[e + 4] = 0; m[e + 5] = s; m[e + 6] = 0; m[e + 7] = 0;
      m[e + 8] = 0; m[e + 9] = 0; m[e + 10] = s; m[e + 11] = 0;
      m[e + 12] = this.p[o]; m[e + 13] = this.p[o + 1]; m[e + 14] = this.p[o + 2]; m[e + 15] = 1;
      last = i;
    }
    this.mesh.count = last + 1; // don't draw the idle tail of the pool
    this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
  }
}
