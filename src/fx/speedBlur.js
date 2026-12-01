// Speed blur: at high speed the picture stretches outward from the point you are
// heading for, sharp in the middle (the rider, the line ahead) and smeared toward the
// edges, with a faint cold haze there: air rushing past.
//
// Only what is close smears (by the depth buffer): the snow and trees whipping past.
// Mountains, ridges and sky stay sharp, as distant things do from a moving rider; a
// screen-wide blur turned the side mountains into a soft smear in wingsuit flight.
//
// Cost only while moving: below SOFT_SPEED the scene renders straight to the screen as
// before. Above it, it renders into a half-float target and one full-screen pass does
// the radial blur. The target must be drawn exactly like the screen (tone mapping and
// sRGB per material, fog mixed in afterwards), or fogged terrain changes colour every
// time the path switches. three.js only does that for a target flagged as an XR target
// (an internal flag: re-check it when upgrading three). So the blur pass copies colours.
import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../core/math.js';

const SPEED = [30, 66]; // m/s: none .. full blur (108 .. 238 km/h)
// A light, soft edge blur already at ordinary riding speed, so going faster reads as a
// gradual build rather than an effect switching on: up to SOFT of full by SOFT_SPEED.
const SOFT_SPEED = [16, 34]; // m/s (58 .. 122 km/h)
const SOFT = 0.3;
const AMOUNT = 0.095; // share of the distance to the centre smeared over, at full blur
const REACH = [16, 60]; // m of view depth: full blur .. none

const vertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

const fragmentShader = /* glsl */ `
uniform sampler2D tScene;
uniform vec2 uCenter;
uniform float uAmount;
uniform float uHaze;
uniform float uAspect;
uniform sampler2D tDepth;
uniform vec2 uClip; // camera near, far
varying vec2 vUv;
void main() {
  vec2 d = vUv - uCenter;
  float r = length(vec2(d.x * uAspect, d.y));
  // View depth in metres (the sky is at the far plane).
  float depth = texture2D(tDepth, vUv).r;
  float dist = uClip.x * uClip.y / (uClip.y - depth * (uClip.y - uClip.x));
  float m = smoothstep(0.14, 0.8, r); // keep the middle sharp
  m *= 1.0 - smoothstep(float(REACH_NEAR), float(REACH_FAR), dist); // and the distance
  float len = uAmount * m;
  // Per-pixel offset of the taps hides the stepping of a few samples as fine grain.
  float jit = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453);
  vec3 acc = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < TAPS; i++) {
    float t = (float(i) + jit) / float(TAPS);
    float w = 1.0 - 0.6 * t;
    acc += texture2D(tScene, vUv - d * len * t).rgb * w;
    wsum += w;
  }
  vec3 col = acc / wsum;
  col = mix(col, vec3(0.8, 0.88, 1.0), 0.12 * uHaze * m * m);
  gl_FragColor = vec4(col, 1.0);
}`;

export class SpeedBlur {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: quality.antialias ? 4 : 0,
      depthTexture: new THREE.DepthTexture(1, 1),
    });
    // Same output as the screen (see the header). Half float stays: three would give an
    // 8-bit sRGB target a format that encodes a second time.
    this.rt.isXRRenderTarget = true;
    this.rt.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.rt.texture },
        tDepth: { value: this.rt.depthTexture },
        uClip: { value: new THREE.Vector2(0.1, 1000) },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uAmount: { value: 0 },
        uHaze: { value: 0 },
        uAspect: { value: 1 },
      },
      defines: { TAPS: quality.antialias ? 10 : 6, REACH_NEAR: REACH[0], REACH_FAR: REACH[1] },
      vertexShader,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
    });
    const geo = new THREE.BufferGeometry(); // one triangle covering the screen
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(geo, this.material);
    this.quad.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.quad);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.strength = 0;
    this.center = new THREE.Vector2(0.5, 0.5);
    this._v = new THREE.Vector3();
    this.warm = false;
  }

  /** Drawing-buffer size in pixels. */
  setSize(w, h) {
    this.rt.setSize(w, h);
    this.material.uniforms.uAspect.value = w / Math.max(h, 1);
  }

  update(dt, ps, camera) {
    const soft = SOFT * smoothstep(SOFT_SPEED[0], SOFT_SPEED[1], ps.speed);
    const full = smoothstep(SPEED[0], SPEED[1], ps.speed);
    this.strength = damp(this.strength, soft + (1 - soft) * full, 2.5, dt);
    // Stream out of the point the rider is heading for (its velocity, projected).
    const v = ps.velocity;
    const sp = v.length();
    let cx = 0.5;
    let cy = 0.5;
    if (sp > 1) {
      const p = this._v.copy(v).multiplyScalar(60 / sp).add(camera.position).project(camera);
      if (p.z < 1) {
        cx = clamp(p.x * 0.5 + 0.5, 0.3, 0.7);
        cy = clamp(p.y * 0.5 + 0.5, 0.3, 0.7);
      }
    }
    this.center.x = damp(this.center.x, cx, 6, dt);
    this.center.y = damp(this.center.y, cy, 6, dt);
  }

  render(scene, camera) {
    const r = this.renderer;
    // The first frame goes through the target once anyway: compiles that path's
    // shader variants at startup instead of as a hitch the first time you go fast.
    if (this.strength < 0.01 && this.warm) {
      r.render(scene, camera);
      return;
    }
    this.warm = true;
    const u = this.material.uniforms;
    u.uAmount.value = AMOUNT * this.strength;
    u.uHaze.value = this.strength;
    u.uCenter.value.copy(this.center);
    u.uClip.value.set(camera.near, camera.far);
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
    r.setRenderTarget(null);
    r.render(this.scene, this.cam);
  }

  dispose() {
    this.rt.depthTexture.dispose();
    this.rt.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
