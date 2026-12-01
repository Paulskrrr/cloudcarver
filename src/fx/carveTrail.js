// Carve trail: a ribbon in a fixed ring buffer of points. Each new point writes two
// vertices and patches six indices; the oldest quad is overwritten in place.
// Fades by distance travelled in the shader, so nothing is rewritten as it ages.
import * as THREE from 'three';
import { PALETTE } from '../art/palette.js';

const SPACING = 0.6; // m between points
const FADE = 70; // m until fully faded

const vert = /* glsl */ `
  attribute float aDist;
  uniform float uDist;
  uniform float uFade;
  varying float vFade;
  void main() {
    vFade = clamp(1.0 - (uDist - aDist) / uFade, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;
const frag = /* glsl */ `
  uniform vec3 uColor;
  varying float vFade;
  void main() {
    gl_FragColor = vec4(uColor, 0.42 * vFade);
    #include <colorspace_fragment>
  }
`;

export class CarveTrail {
  constructor(scene, quality) {
    this.n = quality.trailPoints;
    this.pos = new Float32Array(this.n * 6);
    this.dist = new Float32Array(this.n * 2);
    this.idx = new Uint16Array(this.n * 6);
    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage);
    this.distAttr = new THREE.BufferAttribute(this.dist, 1).setUsage(THREE.DynamicDrawUsage);
    this.idxAttr = new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aDist', this.distAttr);
    this.geometry.setIndex(this.idxAttr);
    this.material = new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: {
        uDist: { value: 0 },
        uFade: { value: FADE },
        uColor: { value: new THREE.Color(PALETTE.trail) },
      },
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this._last = new THREE.Vector3();
    this.reset();
  }

  reset() {
    this.idx.fill(0);
    this.idxAttr.needsUpdate = true;
    this.head = 0;
    this.count = 0;
    this.travel = 0;
    this.connected = false;
    this.material.uniforms.uDist.value = 0;
  }

  setQuad(q, valid) {
    const o = q * 6;
    if (!valid) {
      this.idx.fill(0, o, o + 6);
      return;
    }
    const a = q * 2;
    const b = ((q + 1) % this.n) * 2;
    this.idx[o] = a; this.idx[o + 1] = a + 1; this.idx[o + 2] = b;
    this.idx[o + 3] = a + 1; this.idx[o + 4] = b + 1; this.idx[o + 5] = b;
  }

  update(dt, ps) {
    if (ps.state !== 'ride') {
      this.connected = false;
      return;
    }
    const p = ps.position;
    const moved = this.count ? Math.hypot(p.x - this._last.x, p.z - this._last.z) : SPACING;
    if (moved < SPACING) return;
    this.travel += moved;
    this._last.copy(p);

    // Width grows while carving (more board edge in the snow).
    const half = 0.16 + Math.abs(ps.steer) * 0.12;
    const rx = Math.cos(ps.heading) * half;
    const rz = Math.sin(ps.heading) * half;
    const n = ps.normal;
    const lift = 0.06;
    const h = this.head;
    const v = h * 6;
    this.pos[v] = p.x - rx + n.x * lift;
    this.pos[v + 1] = p.y + n.y * lift;
    this.pos[v + 2] = p.z - rz + n.z * lift;
    this.pos[v + 3] = p.x + rx + n.x * lift;
    this.pos[v + 4] = p.y + n.y * lift;
    this.pos[v + 5] = p.z + rz + n.z * lift;
    this.dist[h * 2] = this.dist[h * 2 + 1] = this.travel;

    const prev = (h - 1 + this.n) % this.n;
    this.setQuad(prev, this.connected && this.count > 0);
    this.setQuad(h, false); // newest -> oldest must not connect
    this.head = (h + 1) % this.n;
    this.count = Math.min(this.count + 1, this.n);
    this.connected = true;

    this.material.uniforms.uDist.value = this.travel;
    this.posAttr.needsUpdate = true;
    this.distAttr.needsUpdate = true;
    this.idxAttr.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
