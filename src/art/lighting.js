// §3 lighting rig: pastel hemisphere fill + one low key light whose tight shadow
// frustum follows the rider. Shadow tint comes from the cool hemisphere sky colour.
import * as THREE from 'three';
import { PALETTE, LIGHT } from './palette.js';

const UP = new THREE.Vector3(0, 1, 0);

export class Lighting {
  constructor(scene, quality) {
    this.hemi = new THREE.HemisphereLight(PALETTE.hemiSky, PALETTE.hemiGround, LIGHT.hemiIntensity);
    scene.add(this.hemi);

    this.sunDir = new THREE.Vector3(...LIGHT.sunDir).normalize();
    const sun = new THREE.DirectionalLight(PALETTE.sun, LIGHT.sunIntensity);
    sun.castShadow = true;
    const ext = quality.shadowExtent;
    const cam = sun.shadow.camera;
    cam.left = -ext;
    cam.right = ext;
    cam.top = ext;
    cam.bottom = -ext;
    cam.near = 1;
    cam.far = 160;
    sun.shadow.mapSize.set(quality.shadowMapSize, quality.shadowMapSize);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.04;
    sun.shadow.radius = quality.shadowRadius; // PCF blur (soft edges)
    scene.add(sun, sun.target);
    this.sun = sun;

    // Light-space basis for texel snapping
    this.forward = this.sunDir.clone().negate();
    this.right = new THREE.Vector3().crossVectors(this.forward, UP).normalize();
    this.up = new THREE.Vector3().crossVectors(this.right, this.forward).normalize();
    this.texel = (2 * ext) / quality.shadowMapSize;
    this.ext = ext;
    this._c = new THREE.Vector3();
  }

  update(dt, ps) {
    // Centre slightly ahead of the rider (downhill) so upcoming obstacles have shadows.
    const c = this._c.copy(ps.position);
    c.z -= this.ext * 0.25;
    // Snap the centre to whole shadow-map texels in light space: stops shadow shimmer.
    const t = this.texel;
    const r = Math.round(c.dot(this.right) / t) * t;
    const u = Math.round(c.dot(this.up) / t) * t;
    const f = c.dot(this.forward);
    c.copy(this.right).multiplyScalar(r).addScaledVector(this.up, u).addScaledVector(this.forward, f);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(this.sunDir, 80);
    this.sun.target.updateMatrixWorld();
  }

  dispose() {
    this.sun.shadow.map?.dispose();
    this.sun.removeFromParent();
    this.sun.target.removeFromParent();
    this.hemi.removeFromParent();
  }
}
