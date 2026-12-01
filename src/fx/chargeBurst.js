// Nitro charge burst: a good landing that charges the nitro sprays a low ring of small
// blue-cyan pixel squares out around the board, plus a few sparkles rising off it. Scaled
// by the charge gained (ps.events.nitroGain, 0..0.4), bigger when the tank just filled.
// Same pixel look as the jet flames (nitroJets.js): hard square sprites snapped to a coarse
// pixel grid, colour stepping through a short ramp. One Points draw call, fixed pool,
// nothing allocated per frame. Mobile tier halves the counts.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng.js';

const N = 80; // particle pool
const PIX = 3; // device pixels per "pixel"
const RING = [8, 24]; // ring squares for the smallest .. largest gain
const SPARKS = [3, 8]; // rising sparkles likewise
const FULL_BOOST = 1.6; // count multiplier when the charge just became full
const GAIN_MAX = 0.4; // gain that counts as "largest"
const RING_SPEED = [3.5, 6]; // m/s outward
const RING_LIFE = [0.3, 0.5]; // s
const SPARK_LIFE = [0.5, 0.85]; // s
const SIZE = 0.2; // m at birth
const CARRY = 0.6; // share of the rider's velocity the burst keeps, so it stays near the board

const vert = /* glsl */ `
  attribute float aAge;
  attribute float aSize;
  attribute float aKind;
  uniform float uScale;
  uniform vec2 uRes;
  uniform float uPix;
  varying float vAge;
  varying float vKind;
  void main() {
    vAge = aAge;
    vKind = aKind;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vec4 clip = projectionMatrix * mv;
    float s = aSize * (1.0 - aAge * aAge);
    float px = s * uScale / max(-mv.z, 0.1);
    gl_PointSize = max(uPix, floor(px / uPix + 0.5) * uPix);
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
  varying float vAge;
  varying float vKind;
  void main() {
    // Sparkles stay light (pale -> cyan); the ring goes cyan -> blue -> deep blue.
    vec3 c;
    if (vKind > 0.5) c = vAge < 0.5 ? uC0 : uC1;
    else c = vAge < 0.35 ? uC1 : vAge < 0.7 ? uC2 : uC2 * 0.8;
    gl_FragColor = vec4(c, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class ChargeBurst {
  constructor(scene, quality) {
    this.rand = mulberry32(0xc4a6);
    this.mobile = !!(quality && quality.name === 'mobile');
    this.n = this.mobile ? N / 2 : N;
    const n = this.n;
    this.pos = new Float32Array(n * 3);
    this.vel = new Float32Array(n * 3);
    this.age = new Float32Array(n).fill(1); // 0..1 of its life; 1 = dead
    this.life = new Float32Array(n).fill(1);
    this.size = new Float32Array(n);
    this.kind = new Float32Array(n); // 0 ring, 1 sparkle
    this.next = 0;
    this.alive = 0;
    this._t1 = new THREE.Vector3();
    this._t2 = new THREE.Vector3();

    const geo = (this.geo = new THREE.BufferGeometry());
    const dyn = (arr, k) => new THREE.BufferAttribute(arr, k).setUsage(THREE.DynamicDrawUsage);
    this.posAttr = dyn(this.pos, 3);
    this.ageAttr = dyn(this.age, 1);
    this.sizeAttr = dyn(this.size, 1);
    this.kindAttr = dyn(this.kind, 1);
    geo.setAttribute('position', this.posAttr);
    geo.setAttribute('aAge', this.ageAttr);
    geo.setAttribute('aSize', this.sizeAttr);
    geo.setAttribute('aKind', this.kindAttr);

    this.mat = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        uScale: { value: 500 },
        uRes: { value: new THREE.Vector2(1, 1) },
        uPix: { value: PIX },
        uC0: { value: new THREE.Color(0xdff6ff) },
        uC1: { value: new THREE.Color(0x6cc4f8) },
        uC2: { value: new THREE.Color(0x3a7fe0) },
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
  }

  reset() {
    this.age.fill(1);
    this.alive = 0;
    this.points.visible = false;
  }

  spawn(p, v, vx, vy, vz, life, size, kind) {
    const i = this.next;
    this.next = (i + 1) % this.n;
    const j = i * 3;
    this.pos[j] = p.x;
    this.pos[j + 1] = p.y;
    this.pos[j + 2] = p.z;
    this.vel[j] = vx + v.x * CARRY;
    this.vel[j + 1] = vy + v.y * CARRY;
    this.vel[j + 2] = vz + v.z * CARRY;
    this.life[i] = life;
    this.age[i] = 0;
    this.size[i] = size;
    this.kind[i] = kind;
  }

  burst(ps, ring = false) {
    const r = this.rand;
    const gain = ring ? GAIN_MAX : ps.events.nitroGain; // a boost ring is always a big one
    const t = Math.min(1, gain / GAIN_MAX);
    const full = ring || ps.nitro >= 0.999;
    const boost = (full ? FULL_BOOST : 1) * (this.mobile ? 0.5 : 1);
    const nRing = Math.round((RING[0] + (RING[1] - RING[0]) * t) * boost);
    const nSpark = Math.round((SPARKS[0] + (SPARKS[1] - SPARKS[0]) * t) * boost);
    const p = ps.position;
    const nrm = ps.normal;
    const v = ps.velocity;
    // Tangent basis of the snow under the board: the ring spreads along it.
    const t1 = this._t1.set(nrm.y, -nrm.x, 0);
    if (t1.lengthSq() < 1e-4) t1.set(1, 0, 0);
    t1.normalize();
    const t2 = this._t2.crossVectors(nrm, t1);
    const scale = 0.8 + 0.4 * t + (full ? 0.3 : 0);
    for (let k = 0; k < nRing; k++) {
      const a = ((k + r() * 0.6) / nRing) * Math.PI * 2;
      const sp = (RING_SPEED[0] + (RING_SPEED[1] - RING_SPEED[0]) * r()) * scale;
      const c = Math.cos(a) * sp;
      const s = Math.sin(a) * sp;
      const up = 0.6 + r() * 0.8;
      this.spawn(
        p,
        v,
        t1.x * c + t2.x * s + nrm.x * up,
        t1.y * c + t2.y * s + nrm.y * up,
        t1.z * c + t2.z * s + nrm.z * up,
        RING_LIFE[0] + (RING_LIFE[1] - RING_LIFE[0]) * r(),
        SIZE * (0.75 + 0.5 * r()),
        0,
      );
    }
    for (let k = 0; k < nSpark; k++) {
      const a = r() * Math.PI * 2;
      const sp = 0.6 + r() * 1.2;
      const c = Math.cos(a) * sp;
      const s = Math.sin(a) * sp;
      const up = 2.5 + r() * 2 + (full ? 1.2 : 0);
      this.spawn(
        p,
        v,
        t1.x * c + t2.x * s + nrm.x * up,
        t1.y * c + t2.y * s + nrm.y * up,
        t1.z * c + t2.z * s + nrm.z * up,
        SPARK_LIFE[0] + (SPARK_LIFE[1] - SPARK_LIFE[0]) * r(),
        SIZE * (0.6 + 0.4 * r()),
        1,
      );
    }
  }

  update(dt, ps) {
    if (ps.events.nitroGain > 0) this.burst(ps);
    if (ps.events.ring) this.burst(ps, true);
    if (this.alive === 0 && ps.events.nitroGain <= 0 && !ps.events.ring) {
      this.points.visible = false;
      return;
    }
    let alive = 0;
    const drag = Math.max(0, 1 - 4 * dt);
    for (let i = 0; i < this.n; i++) {
      if (this.age[i] >= 1) continue;
      const a = this.age[i] + dt / this.life[i];
      if (a >= 1) {
        this.age[i] = 1;
        continue;
      }
      this.age[i] = a;
      const j = i * 3;
      if (this.kind[i] > 0.5) {
        this.vel[j + 1] -= 3 * dt; // sparkles drift up and slow
      } else {
        this.vel[j] *= drag; // the ring skids to a stop and settles
        this.vel[j + 1] = this.vel[j + 1] * drag - 2.5 * dt;
        this.vel[j + 2] *= drag;
      }
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] += this.vel[j + 1] * dt;
      this.pos[j + 2] += this.vel[j + 2] * dt;
      alive++;
    }
    this.alive = alive;
    this.points.visible = alive > 0;
    this.posAttr.needsUpdate = true;
    this.ageAttr.needsUpdate = true;
    this.sizeAttr.needsUpdate = true;
    this.kindAttr.needsUpdate = true;
  }

  dispose() {
    this.points.removeFromParent();
    this.geo.dispose();
    this.mat.dispose();
  }
}
