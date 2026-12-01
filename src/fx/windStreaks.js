// Wind streaks: thin lines parked in the world ahead of the camera, stretched along
// the direction of travel. Visible only at speed. Fixed pool, respawned when passed.
import * as THREE from 'three';
import { clamp, smoothstep } from '../core/math.js';

export class WindStreaks {
  constructor(scene, quality, camera) {
    this.n = quality.streaks;
    this.camera = camera;
    this.anchor = new Float32Array(this.n * 3);
    this.pos = new Float32Array(this.n * 6);
    this.col = new Float32Array(this.n * 8);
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
  }

  reset() {
    this.ready = false;
  }

  respawn(i, near) {
    const cam = this.camera.position;
    const f = this._f;
    const dist = near ? 4 + Math.random() * 50 : 35 + Math.random() * 25;
    const side = (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 10);
    const o = i * 3;
    this.anchor[o] = cam.x + f.x * dist - f.z * side;
    this.anchor[o + 1] = cam.y - 2 + Math.random() * 8;
    this.anchor[o + 2] = cam.z + f.z * dist + f.x * side;
  }

  update(dt, ps) {
    const cam = this.camera.position;
    const f = this._f;
    const hs = Math.hypot(ps.velocity.x, ps.velocity.z);
    if (hs > 0.5) f.set(ps.velocity.x / hs, 0, ps.velocity.z / hs);
    else f.set(0, 0, -1);

    if (!this.ready) {
      for (let i = 0; i < this.n; i++) this.respawn(i, true);
      this.ready = true;
    }
    const strength = ps.state === 'crash' ? 0 : smoothstep(0.5, 1.0, ps.speedFrac) * 0.6;
    this.lines.visible = strength > 0.01;
    if (!this.lines.visible) return;

    const len = 0.8 + ps.speed * 0.12;
    const vy = clamp(ps.velocity.y / Math.max(ps.speed, 1), -1, 1);
    for (let i = 0; i < this.n; i++) {
      const o = i * 3;
      const ahead = (this.anchor[o] - cam.x) * f.x + (this.anchor[o + 2] - cam.z) * f.z;
      if (ahead < 1) this.respawn(i, false);
      const ax = this.anchor[o], ay = this.anchor[o + 1], az = this.anchor[o + 2];
      const p = i * 6;
      this.pos[p] = ax; this.pos[p + 1] = ay; this.pos[p + 2] = az;
      this.pos[p + 3] = ax - f.x * len; this.pos[p + 4] = ay - vy * len; this.pos[p + 5] = az - f.z * len;
      // Fade in with distance so streaks don't pop.
      const a = strength * (1 - smoothstep(25, 55, ahead));
      const c = i * 8;
      this.col[c] = this.col[c + 1] = this.col[c + 2] = 1;
      this.col[c + 3] = 0;
      this.col[c + 4] = this.col[c + 5] = this.col[c + 6] = 1;
      this.col[c + 7] = a;
    }
    this.posAttr.needsUpdate = this.colAttr.needsUpdate = true;
  }

  dispose() {
    this.lines.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
