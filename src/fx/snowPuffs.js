// Snow spray: a fixed pool of points with a procedural soft-disc sprite (no textures).
import * as THREE from 'three';
import { PALETTE } from '../art/palette.js';

const vert = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  uniform float uScale;
  varying float vAlpha;
  void main() {
    vAlpha = aAlpha;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = aSize * uScale / max(-mv.z, 0.1);
    gl_Position = projectionMatrix * mv;
  }
`;
const frag = /* glsl */ `
  uniform vec3 uColor;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = smoothstep(0.5, 0.15, d) * vAlpha;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uColor, a);
    #include <colorspace_fragment>
  }
`;

export class SnowPuffs {
  constructor(scene, quality) {
    const n = (this.n = quality.particles);
    this.p = new Float32Array(n * 3);
    this.v = new Float32Array(n * 3);
    this.life = new Float32Array(n);
    this.maxLife = new Float32Array(n).fill(1);
    this.baseSize = new Float32Array(n);
    this.size = new Float32Array(n);
    this.alpha = new Float32Array(n);
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.p, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { uScale: { value: 400 }, uColor: { value: new THREE.Color(PALETTE.puff) } },
      transparent: true,
      depthWrite: false,
    });
    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    scene.add(this.points);
    this.next = 0;
    this.carry = 0;
  }

  reset() {
    this.life.fill(0);
    this.alpha.fill(0);
    this.size.fill(0);
    this.alphaAttr.needsUpdate = this.sizeAttr.needsUpdate = true;
  }

  /** Point size scale = drawing-buffer height / (2 tan(fov/2)). */
  setViewport(heightPx, fovDeg) {
    this.material.uniforms.uScale.value = heightPx / (2 * Math.tan((fovDeg * Math.PI) / 360));
  }

  spawn(x, y, z, vx, vy, vz, size, life) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    const o = i * 3;
    this.p[o] = x; this.p[o + 1] = y; this.p[o + 2] = z;
    this.v[o] = vx; this.v[o + 1] = vy; this.v[o + 2] = vz;
    this.life[i] = this.maxLife[i] = life;
    this.baseSize[i] = size;
  }

  burst(ps, count, power) {
    const p = ps.position;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const s = power * (0.4 + Math.random() * 0.8);
      this.spawn(p.x, p.y + 0.15, p.z, Math.cos(a) * s + ps.velocity.x * 0.3, power * (0.4 + Math.random() * 0.6), Math.sin(a) * s + ps.velocity.z * 0.3, 0.35 + Math.random() * 0.4, 0.6 + Math.random() * 0.5);
    }
  }

  update(dt, ps) {
    const ev = ps.events;
    if (ev.landed) this.burst(ps, Math.min(40, 10 + ev.landImpact * 3), 2 + ev.landImpact * 0.25);
    if (ev.crashed) this.burst(ps, 50, 4);
    if (ev.ollie) this.burst(ps, 8, 1.5);

    // Continuous spray from the board edge while carving / at speed.
    if (ps.state === 'ride') {
      const rate = (Math.abs(ps.steer) * 90 + 12) * ps.speedFrac;
      this.carry += rate * dt;
      const side = ps.steer >= 0 ? -1 : 1; // spray to the outside of the turn
      const cx = Math.cos(ps.heading), cz = Math.sin(ps.heading);
      const fx = Math.sin(ps.heading), fz = -Math.cos(ps.heading);
      while (this.carry >= 1) {
        this.carry -= 1;
        const sp = 1.5 + Math.random() * 2.5 * (0.3 + Math.abs(ps.steer));
        this.spawn(
          ps.position.x - fx * 0.5 + side * cx * 0.15,
          ps.position.y + 0.08,
          ps.position.z - fz * 0.5 + side * cz * 0.15,
          ps.velocity.x * 0.55 + side * cx * sp + (Math.random() - 0.5),
          0.8 + Math.random() * 1.6,
          ps.velocity.z * 0.55 + side * cz * sp + (Math.random() - 0.5),
          0.18 + Math.random() * 0.25,
          0.35 + Math.random() * 0.35,
        );
      }
    } else this.carry = 0;

    // Integrate the pool.
    const drag = Math.exp(-2.5 * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.life[i] <= 0) {
        if (this.alpha[i] !== 0) this.alpha[i] = 0;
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
      this.alpha[i] = t * 0.9;
      this.size[i] = this.baseSize[i] * (1.8 - t);
    }
    this.posAttr.needsUpdate = this.sizeAttr.needsUpdate = this.alphaAttr.needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
