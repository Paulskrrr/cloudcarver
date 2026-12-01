// Speed blur: at high speed the picture stretches outward from the point you are
// heading for, sharp in the middle (the rider, the line ahead) and smeared toward the
// edges, with a faint cold haze there: air rushing past.
//
// Cost only while fast: below the threshold the scene renders straight to the screen as
// before. Above it, it renders into a half-float target and one full-screen pass does
// the radial blur, then tone mapping and sRGB output (what the renderer would have done
// on the way to the screen). The sky, ridges and fog colour aren't tone mapped on the
// direct path, so on this one they're pre-inverted (art/untone.js): both paths look
// identical at zero blur.
import * as THREE from 'three';
import { clamp, damp, smoothstep } from '../core/math.js';
import { UNTONE, untoneColor } from '../art/untone.js';

const SPEED = [30, 54]; // m/s: none .. full blur (108 .. 194 km/h)
const AMOUNT = 0.075; // share of the distance to the centre smeared over, at full blur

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
varying vec2 vUv;
void main() {
  vec2 d = vUv - uCenter;
  float r = length(vec2(d.x * uAspect, d.y));
  float m = smoothstep(0.14, 0.8, r); // keep the middle sharp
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
  col += vec3(0.8, 0.88, 1.0) * (0.07 * uHaze * m * m);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class SpeedBlur {
  constructor(renderer, quality) {
    this.renderer = renderer;
    this.rt = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: quality.antialias ? 4 : 0,
    });
    this.material = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.rt.texture },
        uCenter: { value: new THREE.Vector2(0.5, 0.5) },
        uAmount: { value: 0 },
        uHaze: { value: 0 },
        uAspect: { value: 1 },
      },
      defines: { TAPS: quality.antialias ? 10 : 6 },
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
    this._fog = new THREE.Color();
    this._fogUntoned = new THREE.Color();
  }

  /** Drawing-buffer size in pixels. */
  setSize(w, h) {
    this.rt.setSize(w, h);
    this.material.uniforms.uAspect.value = w / Math.max(h, 1);
  }

  update(dt, ps, camera) {
    this.strength = damp(this.strength, smoothstep(SPEED[0], SPEED[1], ps.speed), 2.5, dt);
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
    const fog = scene.fog;
    if (fog) {
      this._fog.copy(fog.color);
      fog.color.copy(untoneColor(this._fog, r.toneMappingExposure, this._fogUntoned));
    }
    UNTONE.uUntone.value = 1;
    UNTONE.uUntoneExposure.value = r.toneMappingExposure;
    r.setRenderTarget(this.rt);
    r.render(scene, camera);
    r.setRenderTarget(null);
    UNTONE.uUntone.value = 0;
    if (fog) fog.color.copy(this._fog);
    r.render(this.scene, this.cam);
  }

  dispose() {
    this.rt.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
