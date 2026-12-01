// Nitro jet flames: blue, pixelated exhaust out of the two pack nozzles while the nitro
// burns. One Points draw call. The pixel look comes from the shader: every sprite is a
// hard square whose size and screen position snap to a coarse pixel grid (PIX device
// pixels), and its colour steps through a 4-colour ramp (white core -> cyan -> blue ->
// deep blue) instead of blending smoothly. Opaque, not additive: over bright snow an
// additive blue would wash out to white.
// Reads Rider.jetL / jetR / jetDir (world, set in Rider.update while burning): list the
// rider before this module in Game.visuals.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';

const N = 96; // particle pool (both jets)
const RATE = 80; // particles per second per jet
const LIFE = [0.14, 0.26]; // s
const SIZE = 0.26; // m at birth (grows a little, then shrinks)
const PIX = 3; // device pixels per "pixel" of the flame
const PUSH = 4.5; // m/s out of the nozzle
const BACK = 5; // m/s straight back from the travel direction
const CARRY = 0.6; // share of the rider's velocity the exhaust keeps (the rest trails off)

const vert = /* glsl */ `
  attribute float aAge;
  attribute float aSize;
  uniform float uScale;
  uniform vec2 uRes;
  uniform float uPix;
  varying float vAge;
  void main() {
    vAge = aAge;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec4 clip = projectionMatrix * mv;
    // Grow a touch, then shrink to nothing; snap the size to whole flame pixels.
    float s = aSize * (1.0 + 0.4 * aAge) * (1.0 - aAge * aAge);
    float px = s * uScale / max(-mv.z, 0.1);
    gl_PointSize = max(uPix, floor(px / uPix + 0.5) * uPix);
    // Snap the centre to the flame-pixel grid too, so neighbours line up like pixel art.
    vec2 grid = uRes / uPix;
    vec2 ndc = clip.xy / clip.w;
    ndc = (floor((ndc * 0.5 + 0.5) * grid) + 0.5) / grid * 2.0 - 1.0;
    clip.xy = ndc * clip.w;
    gl_Position = aAge >= 1.0 ? vec4(2.0, 2.0, 2.0, 1.0) : clip;
  }
`;
const frag = /* glsl */ `
  uniform vec3 uC0;
  uniform vec3 uC1;
  uniform vec3 uC2;
  uniform vec3 uC3;
  varying float vAge;
  void main() {
    // Hard 4-step ramp by age, no smooth blending: that's the 8-bit read.
    vec3 c = vAge < 0.1 ? uC0 : vAge < 0.36 ? uC1 : vAge < 0.66 ? uC2 : uC3;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class NitroJets {
  constructor(scene, rider, quality) {
    this.rider = rider;
    this.rand = mulberry32(0x6a17);
    this.n = quality && quality.name === 'mobile' ? N / 2 : N;
    const n = this.n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n).fill(1); // 0..1 of its life; 1 = dead
    this.life = new Float32Array(n).fill(1);
    this.size = new Float32Array(n);
    this.next = 0;
    this.carry = [0, 0]; // fractional spawns per jet

    const geo = (this.geo = new THREE.BufferGeometry());
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.ageAttr = new THREE.BufferAttribute(this.age, 1).setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aAge', this.ageAttr);
    geo.setAttribute('aSize', new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));

    const col = (h) => new THREE.Color(h);
    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        uScale: { value: 500 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPix: { value: PIX },
        uC0: { value: col(0xcdeeff) },
        uC1: { value: col(0x6cc4f8) },
        uC2: { value: col(0x3a7fe0) },
        uC3: { value: col(0x3048a8) },
      },
      depthWrite: false,
      fog: false,
    });
    const pts = (this.points = new THREE.Points(geo, this.mat));
    pts.frustumCulled = false;
    pts.visible = false;
    pts.renderOrder = 3;
    const size = new THREE.Vector2();
    pts.onBeforeRender = (renderer, _scene, camera) => {
      renderer.getDrawingBufferSize(size);
      const u = this.mat.uniforms;
      u.uRes.value.copy(size);
      u.uScale.value = size.y / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      u.uPix.value = Math.max(2, Math.round(PIX * renderer.getPixelRatio()));
    };
    scene.add(pts);
    this.alive = 0;
  }

  reset() {
    this.age.fill(1);
    this.alive = 0;
    this.carry[0] = this.carry[1] = 0;
    this.points.visible = false;
  }

  spawn(src, dir, v, back, u, dt) {
    const r = this.rand;
    const i = this.next;
    this.next = (i + 1) % this.n;
    const j = i * 3;
    const jit = 1.2;
    const vx = v.x * CARRY + dir.x * PUSH + back.x * BACK + (r() - 0.5) * jit;
    const vy = v.y * CARRY + dir.y * PUSH + back.y * BACK + (r() - 0.5) * jit + 0.6;
    const vz = v.z * CARRY + dir.z * PUSH + back.z * BACK + (r() - 0.5) * jit;
    // Born somewhere during the last frame: start where the nozzle was then and fly the
    // rest of the frame, so a fast rider leaves a continuous plume, not dotted clumps.
    const lag = (1 - u) * dt;
    this.pos[j] = src.x - v.x * lag + vx * lag;
    this.pos[j + 1] = src.y - v.y * lag + vy * lag;
    this.pos[j + 2] = src.z - v.z * lag + vz * lag;
    this.vel[j] = vx;
    this.vel[j + 1] = vy;
    this.vel[j + 2] = vz;
    this.life[i] = LIFE[0] + (LIFE[1] - LIFE[0]) * r();
    this.age[i] = lag / this.life[i];
    this.size[i] = SIZE * (0.7 + 0.6 * r());
  }

  update(dt, ps) {
    const burning = ps.nitroBurn > 0;
    if (!burning && this.alive === 0) {
      this.points.visible = false;
      return;
    }
    const rider = this.rider;
    if (burning) {
      const v = ps.velocity;
      const sp = v.length();
      const back = this._back || (this._back = new THREE.Vector3());
      if (sp > 0.5) back.copy(v).multiplyScalar(-1 / sp);
      else back.set(0, 0, 1);
      // The last half second sputters out.
      const rate = RATE * Math.min(1, ps.nitroBurn * 10) * (ps.events.nitroStart ? 3 : 1);
      const jets = [rider.jetL, rider.jetR];
      for (let k = 0; k < 2; k++) {
        this.carry[k] += rate * dt;
        while (this.carry[k] >= 1) {
          this.carry[k] -= 1;
          this.spawn(jets[k], rider.jetDir, v, back, this.rand(), dt);
        }
      }
    }
    let alive = 0;
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= 1) continue;
      const a = this.age[i] + dt / this.life[i];
      if (a >= 1) {
        this.age[i] = 1;
        continue;
      }
      this.age[i] = a;
      const j = i * 3;
      this.vel[j] *= 1 - 3 * dt; // the plume slows off the nozzle
      this.vel[j + 2] *= 1 - 3 * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      alive++;
    }
    this.alive = alive;
    this.points.visible = alive > 0;
    this.posAttr.needsUpdate = true;
    this.ageAttr.needsUpdate = true;
    this.geo.attributes.aSize.needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
