// Sky dome (§3): back-side sphere with a 3-stop vertical gradient
// horizon #FBD1B7 -> mid #C5B9E8 -> zenith #6C9BE0, plus a warm sun glow.
// No tone mapping here: three.js mixes fog in after tone mapping, so the horizon must
// output the raw fog colour for distant terrain to dissolve into the sky seamlessly.
import * as THREE from 'three';
import { UNTONE, UNTONE_GLSL } from './untone.js';
import { PALETTE, LIGHT } from './palette.js';
import { buildRidges } from './ridges.js';

const vert = /* glsl */ `
  varying vec3 vDir;
  void main() {
    vDir = normalize(position);
    vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    gl_Position = p.xyww; // pin to the far plane
  }
`;

const frag = /* glsl */ `
  ${UNTONE_GLSL}
  uniform vec3 uZenith;
  uniform vec3 uMid;
  uniform vec3 uHorizon;
  uniform vec3 uSun;
  uniform vec3 uSunDir;
  varying vec3 vDir;
  void main() {
    vec3 d = normalize(vDir);
    float h = max(d.y, 0.0);
    vec3 col = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
    col = mix(col, uZenith, smoothstep(0.22, 0.75, h));
    float s = max(dot(d, uSunDir), 0.0);
    col += uSun * (pow(s, 900.0) * 0.9 + pow(s, 16.0) * 0.16);
    gl_FragColor = vec4(untoneIfBlurring(col), 1.0);
    #include <colorspace_fragment>
  }
`;

export class Sky {
  constructor(scene, radius) {
    this.geometry = new THREE.SphereGeometry(radius, 24, 12);
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        ...UNTONE,
        uZenith: { value: new THREE.Color(PALETTE.skyZenith) },
        uMid: { value: new THREE.Color(PALETTE.skyMid) },
        uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
        uSun: { value: new THREE.Color(PALETTE.sun) },
        uSunDir: { value: new THREE.Vector3(...LIGHT.sunDir).normalize() },
      },
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1;
    scene.add(this.mesh);
    // Distant mountain silhouettes ride along with the dome.
    this.ridges = buildRidges(radius);
    this.mesh.add(this.ridges);
  }

  update(camera) {
    this.mesh.position.copy(camera.position);
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
    this.ridges.geometry.dispose();
    this.ridges.material.dispose();
  }
}
