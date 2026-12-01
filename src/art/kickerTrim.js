// §4 park features: a thin emissive cyan strip along each kicker lip, so the take-off
// line reads from far away. A tiny instanced pool, repositioned as kickers come into view.
import * as THREE from 'three';
import { WORLD } from '../config.js';

const POOL = 4;

export class KickerTrim {
  constructor(scene, heightfield, mats) {
    this.hf = heightfield;
    // Unit-length rounded tube along x; scaled to each lip's width.
    this.geometry = new THREE.CapsuleGeometry(0.11, 1, 4, 8).rotateZ(Math.PI / 2);
    this.mesh = new THREE.InstancedMesh(this.geometry, mats.trim, POOL);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
    this.keys = new Int32Array(POOL).fill(-1);
    this._lip = {};
    this._m = new THREE.Matrix4();
    this._zero = new THREE.Matrix4().makeScale(0, 0, 0);
  }

  reset() {
    this.keys.fill(-1);
  }

  update(dt, ps) {
    const d = -ps.position.z;
    const KC = WORLD.kickerCell;
    const k0 = Math.floor((d - 40) / KC);
    let dirty = false;
    for (let i = 0; i < POOL; i++) {
      const k = k0 + i;
      const slot = ((k % POOL) + POOL) % POOL;
      if (this.keys[slot] === k) continue;
      this.keys[slot] = k;
      dirty = true;
      const lip = this.hf.kickerLip(k, this._lip);
      if (!lip) {
        this.mesh.setMatrixAt(slot, this._zero);
        continue;
      }
      const y = this.hf.height(lip.x, lip.z) + 0.08; // sit on the snow, not in it
      this._m.makeScale(lip.halfWidth * 2, 1, 1).setPosition(lip.x, y, lip.z);
      this.mesh.setMatrixAt(slot, this._m);
    }
    if (dirty) this.mesh.instanceMatrix.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    this.mesh.dispose();
    this.geometry.dispose();
  }
}
