// Wind streaks: thin lines parked in the world ahead of the camera, stretched along
// the direction of travel (dives included). Visible only at speed, longer and brighter
// toward the top end (ps.rush). Fixed pool, respawned when passed.
// Each streak is two segments (tail, middle, head) with only the middle opaque, so it
// feathers out at both ends, and the whole layer breathes in and out slowly.
import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../core/math.js';

// Steepest pitch (vertical part of the unit direction) the streak field follows: past
// this a dive would carry the whole field out of view below the camera.
const MAX_PITCH = 0.6;

export class WindStreaks {
  constructor(scene, quality, camera) {
    this.n = quality.streaks;
    this.camera = camera;
    this.anchor = new Float32Array(this.n * 3);
    this.pos = new Float32Array(this.n * 12); // 4 vertices: tail-mid, mid-head
    this.col = new Float32Array(this.n * 16).fill(1); // white; only alpha changes
    for (let i = 3; i < this.col.length; i += 4) this.col[i] = 0;
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('color', this.colAttr);
    this.material = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, fog: false });
    this.lines = new THREE.LineSegments(this.geometry, this.material);
    this.lines.frustumCulled = false;
    scene.add(this.lines);
    this._f = new THREE.Vector3();
    this.ready = false;
    this.strength = 0;
  }

  reset() {
    this.ready = false;
    this.strength = 0;
  }

  respawn(i, near) {
    const cam = this.camera.position;
    const f = this._f;
    const dist = near ? 4 + Math.random() * 50 : 35 + Math.random() * 25;
    const side = (Math.random() < 0.5 ? -1 : 1) * (3 + Math.random() * 10); // off the middle: the speed blur owns it
    const o = i * 3;
    const flat = Math.hypot(f.x, f.z);
    this.anchor[o] = cam.x + f.x * dist - (f.z / flat) * side;
    this.anchor[o + 1] = cam.y + f.y * dist - 2 + Math.random() * 8;
    this.anchor[o + 2] = cam.z + f.z * dist + (f.x / flat) * side;
  }

  update(dt, ps) {
    const cam = this.camera.position;
    const f = this._f;
    const hs = Math.hypot(ps.velocity.x, ps.velocity.z);
    // Direction of travel, pitched with the flight path (see MAX_PITCH).
    const pitch = clamp(ps.velocity.y / Math.max(ps.speed, 1), -MAX_PITCH, MAX_PITCH);
    const flat = Math.sqrt(1 - pitch * pitch);
    if (hs > 0.5) f.set((ps.velocity.x / hs) * flat, pitch, (ps.velocity.z / hs) * flat);
    else f.set(0, pitch, -flat);

    if (!this.ready) {
      for (let i = 0; i < this.n; i++) this.respawn(i, true);
      this.ready = true;
    }
    // Subtle (a calm game), and eased over about a second so it never snaps on.
    const target = smoothstep(0.6, 1.05, ps.speedFrac) * (0.4 + 0.2 * ps.rush);
    this.strength = damp(this.strength, target, 1.8, dt);
    this.lines.visible = this.strength > 0.01;
    if (!this.lines.visible) return;

    const len = (1.2 + ps.speed * 0.13) * (1 + 0.5 * ps.rush);
    for (let i = 0; i < this.n; i++) {
      const o = i * 3;
      const a3 = this.anchor;
      const ahead = (a3[o] - cam.x) * f.x + (a3[o + 1] - cam.y) * f.y + (a3[o + 2] - cam.z) * f.z;
      // Passed, or drifted far off the line of travel (dives steeper than MAX_PITCH).
      const off = a3[o + 1] - cam.y - f.y * ahead;
      if (ahead < 1 || Math.abs(off) > 14) this.respawn(i, false);
      const ax = this.anchor[o], ay = this.anchor[o + 1], az = this.anchor[o + 2];
      const mx = ax - f.x * len * 0.5, my = ay - f.y * len * 0.5, mz = az - f.z * len * 0.5;
      const p = i * 12;
      const pos = this.pos;
      pos[p] = ax; pos[p + 1] = ay; pos[p + 2] = az;
      pos[p + 3] = pos[p + 6] = mx; pos[p + 4] = pos[p + 7] = my; pos[p + 5] = pos[p + 8] = mz;
      pos[p + 9] = ax - f.x * len; pos[p + 10] = ay - f.y * len; pos[p + 11] = az - f.z * len;
      // Fade in far ahead and out again close by, so streaks never pop.
      const a = this.strength * (1 - smoothstep(25, 55, ahead)) * smoothstep(1, 9, ahead);
      const c = i * 16;
      this.col[c + 7] = this.col[c + 11] = a;
    }
    this.posAttr.needsUpdate = this.colAttr.needsUpdate = true;
  }

  dispose() {
    this.lines.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
