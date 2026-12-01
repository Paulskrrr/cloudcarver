// Wingtip light trails: two thin glowing ribbons streaming from the gloves (the wing
// tips) the whole time the wingsuit is out: short and faint in a slow glide, long and
// bright in a dive. A fainter, shorter pair streams from the hands in a board dive. Same ring-buffer ribbon as CarveTrail, but both
// trails share one geometry (one draw call), they fade by age rather than distance, and
// each ribbon is turned to face the camera so it reads from any angle.
// Reads Rider.tipL / tipR (world positions, set in Rider.update): list the rider before
// this module in Game.visuals.
import * as THREE from 'three';
import { PALETTE } from '../art/palette.js';
import { damp, lerp, smoothstep } from '../core/math.js';

const N = 40; // points per trail
const SPACING = 0.45; // m between points
const LIFE = [0.14, 0.36]; // s until a point has faded out: slow .. fast (~2.5 m .. ~15 m long)
const MAX_LENGTH = 17; // m: at top-end speeds the life shortens instead, or the trail runs past the camera
const NEAR = [2.5, 6.5]; // m from the camera: the trail streams back toward it, so fade it out up close
const HALF = 0.05; // m half-width at the head
const SPEED = [16, 40]; // m/s: shortest / faintest .. longest / brightest (glide ~26, full dive ~43)
const MIN_I = 0.3; // intensity at the slow end: always there, just quiet
// Board dive (lying on the board): its own, subtler slipstream off the hands.
const PRONE_I = 0.45; // x the wingsuit's intensity at the same speed
const PRONE_LIFE = 0.7; // x the wingsuit's trail length
const PRONE_HALF = 0.6; // x the wingsuit's width

const vert = /* glsl */ `
  attribute float aTime;
  attribute float aSide;
  attribute float aI;
  uniform float uTime;
  uniform float uLife;
  uniform vec2 uNear;
  varying float vFade;
  varying float vSide;
  varying float vI;
  void main() {
    float age = uTime - aTime;
    vFade = clamp(1.0 - age / uLife, 0.0, 1.0);
    vSide = aSide;
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vI = aI * smoothstep(uNear.x, uNear.y, -mv.z);
    gl_Position = projectionMatrix * mv;
  }
`;
const frag = /* glsl */ `
  uniform vec3 uCore;
  uniform vec3 uGlow;
  varying float vFade;
  varying float vSide;
  varying float vI;
  void main() {
    float a = abs(vSide);
    float core = 1.0 - smoothstep(0.0, 0.45, a);
    float glow = 1.0 - smoothstep(0.2, 1.0, a);
    float f = vFade * vFade * vI;
    vec3 c = mix(uGlow, uCore, core);
    gl_FragColor = vec4(c * (0.6 * glow + 0.9 * core) * f, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class WingTrails {
  constructor(scene, rider, camera) {
    this.rider = rider;
    this.camera = camera;
    const n = N * 2; // two trails, back to back
    this.pos = new Float32Array(n * 6);
    this.time = new Float32Array(n * 2);
    this.inten = new Float32Array(n * 2);
    this.idx = new Uint16Array(n * 6);
    const side = new Float32Array(n * 2);
    for (let i = 0; i < side.length; i++) side[i] = i & 1 ? 1 : -1;
    const g = (this.geometry = new THREE.BufferGeometry());
    const dyn = (arr, k) => new THREE.BufferAttribute(arr, k).setUsage(THREE.DynamicDrawUsage);
    this.posAttr = dyn(this.pos, 3);
    this.timeAttr = dyn(this.time, 1);
    this.iAttr = dyn(this.inten, 1);
    this.idxAttr = dyn(this.idx, 1);
    g.setAttribute('position', this.posAttr);
    g.setAttribute('aTime', this.timeAttr);
    g.setAttribute('aI', this.iAttr);
    g.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
    g.setIndex(this.idxAttr);
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        uTime: { value: 0 },
        uLife: { value: LIFE[1] },
        uNear: { value: new THREE.Vector2(NEAR[0], NEAR[1]) },
        uCore: { value: new THREE.Color(0xffffff) },
        uGlow: { value: new THREE.Color(PALETTE.cyan) },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.mesh = new THREE.Mesh(g, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2;
    scene.add(this.mesh);
    this.trails = [0, 1].map((k) => ({ base: k * N, head: 0, count: 0, connected: false, last: new THREE.Vector3() }));
    this._w = new THREE.Vector3();
    this._d = new THREE.Vector3();
    this._c = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.idx.fill(0);
    this.idxAttr.needsUpdate = true;
    this.t = 0;
    this.life = LIFE[1];
    this.style = 1;
    this.half = HALF;
    for (const tr of this.trails) {
      tr.head = tr.count = 0;
      tr.connected = false;
    }
  }

  setQuad(tr, q, valid) {
    const o = (tr.base + q) * 6;
    if (!valid) {
      this.idx.fill(0, o, o + 6);
      return;
    }
    const a = (tr.base + q) * 2;
    const b = (tr.base + ((q + 1) % N)) * 2;
    this.idx[o] = a; this.idx[o + 1] = a + 1; this.idx[o + 2] = b;
    this.idx[o + 3] = a + 1; this.idx[o + 4] = b + 1; this.idx[o + 5] = b;
  }

  update(dt, ps) {
    this.t += dt;
    this.material.uniforms.uTime.value = this.t;
    // Strength and length follow speed; wings out vs lying on the board picks the style.
    const f = smoothstep(SPEED[0], SPEED[1], ps.speed);
    const base = MIN_I + (1 - MIN_I) * f;
    const wing = ps.state === 'wingsuit' ? ps.wing : 0;
    const prone = smoothstep(0, 1, this.rider.prone);
    const k = base * Math.max(wing, prone * PRONE_I);
    const mix = wing > 0.02 ? 1 : prone > 0.02 ? 0 : this.style; // 1 wingsuit .. 0 board dive
    this.style = damp(this.style, mix, 4, dt);
    // Eased, since a uniform change re-times the whole drawn trail at once.
    const life = Math.min(lerp(LIFE[0], LIFE[1], f), MAX_LENGTH / Math.max(ps.speed, 1));
    this.life = damp(this.life, life * lerp(PRONE_LIFE, 1, this.style), 3, dt);
    this.material.uniforms.uLife.value = this.life;
    this.half = HALF * lerp(PRONE_HALF, 1, this.style);
    if (k < 0.02) {
      for (const tr of this.trails) tr.connected = false; // what's drawn fades out by age
      return;
    }
    this.emit(this.trails[0], this.rider.tipL, k);
    this.emit(this.trails[1], this.rider.tipR, k);
  }

  emit(tr, tip, k) {
    if (tr.connected && tip.distanceTo(tr.last) < SPACING) return;
    // Width across the trail, facing the camera.
    const d = tr.connected ? this._d.subVectors(tip, tr.last) : this._d.set(0, 0, -1);
    const w = this._w.crossVectors(d, this._c.subVectors(this.camera.position, tip)).normalize().multiplyScalar(this.half);
    tr.last.copy(tip);
    const h = tr.head;
    const v = (tr.base + h) * 6;
    this.pos[v] = tip.x - w.x;
    this.pos[v + 1] = tip.y - w.y;
    this.pos[v + 2] = tip.z - w.z;
    this.pos[v + 3] = tip.x + w.x;
    this.pos[v + 4] = tip.y + w.y;
    this.pos[v + 5] = tip.z + w.z;
    const s = (tr.base + h) * 2;
    this.time[s] = this.time[s + 1] = this.t;
    this.inten[s] = this.inten[s + 1] = k;
    this.setQuad(tr, (h - 1 + N) % N, tr.connected && tr.count > 0);
    this.setQuad(tr, h, false); // newest -> oldest must not connect
    tr.head = (h + 1) % N;
    tr.count = Math.min(tr.count + 1, N);
    tr.connected = true;
    this.posAttr.needsUpdate = true;
    this.timeAttr.needsUpdate = true;
    this.iAttr.needsUpdate = true;
    this.idxAttr.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
