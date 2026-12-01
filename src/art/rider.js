// Low-poly snowboarder. Reads the player snapshot; never touches physics.
// Hierarchy: root (feet, aligned to ground + yaw + lean) -> body (crouch) -> parts.
import * as THREE from 'three';
import { clamp, damp } from '../core/math.js';

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export class Rider {
  constructor(scene, mats) {
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.upper = new THREE.Group(); // shoulders twisted toward the nose, like a real rider
    this.upper.rotation.y = 0.55;
    this.root.add(this.body);
    this.body.add(this.upper);

    // Shared geometries (disposed in dispose()).
    this.geos = {
      board: new THREE.BoxGeometry(0.3, 0.05, 1.5),
      leg: new THREE.BoxGeometry(0.17, 0.62, 0.17),
      torso: new THREE.BoxGeometry(0.3, 0.56, 0.46),
      arm: new THREE.BoxGeometry(0.12, 0.12, 0.5),
      head: new THREE.IcosahedronGeometry(0.17, 1),
      goggles: new THREE.BoxGeometry(0.08, 0.09, 0.24),
    };
    const g = this.geos;
    const part = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      return m;
    };
    // Stance is sideways: board along local z, rider faces +x.
    this.board = part(g.board, mats.board, 0, 0.03, 0);
    this.root.add(this.board);
    this.body.add(
      part(g.leg, mats.pants, 0, 0.36, -0.23),
      part(g.leg, mats.pants, 0, 0.36, 0.23),
    );
    this.upper.add(
      part(g.torso, mats.jacket, 0.02, 0.94, 0),
      part(g.arm, mats.jacket, 0, 1.08, -0.45),
      part(g.arm, mats.jacket, 0, 1.08, 0.45),
      part(g.head, mats.helmet, 0.03, 1.38, 0),
      part(g.goggles, mats.goggles, 0.16, 1.39, 0),
    );
    scene.add(this.root);

    this.up = new THREE.Vector3(0, 1, 0);
    this.lean = 0;
    this.crouch = 0;
    this.tumble = new THREE.Quaternion();
    this.tumbleAxis = new THREE.Vector3(1, 0, 0);
    this.tumbleRate = 0;
    this._qA = new THREE.Quaternion();
    this._qY = new THREE.Quaternion();
    this._qR = new THREE.Quaternion();
    this._qT = new THREE.Quaternion();
  }

  reset() {
    this.up.set(0, 1, 0);
    this.lean = 0;
    this.crouch = 0;
    this.tumble.identity();
    this.tumbleRate = 0;
  }

  update(dt, ps) {
    this.root.position.copy(ps.position);

    const grounded = ps.state === 'ride';
    const targetUp = grounded || ps.state === 'crash' ? ps.normal : Y;
    this.up.lerp(targetUp, 1 - Math.exp(-14 * dt)).normalize();

    const carve = grounded ? -ps.steer * clamp(ps.speedFrac * 1.6, 0, 1) * 0.5 : 0;
    this.lean = damp(this.lean, carve, 10, dt);

    // Crouch: deeper with speed and carving; tucked in the air.
    let c = 0.12 + 0.1 * ps.speedFrac + 0.12 * Math.abs(ps.steer);
    if (ps.state === 'air') c = 0.32;
    if (ps.events.landed) this.crouch = 0.45; // absorb the landing
    this.crouch = damp(this.crouch, c, 8, dt);
    this.body.position.y = -this.crouch * 0.35;
    this.body.scale.y = 1 - this.crouch * 0.25;

    this._qA.setFromUnitVectors(Y, this.up);
    this._qY.setFromAxisAngle(Y, -ps.heading);
    this._qR.setFromAxisAngle(Z, this.lean);
    this.root.quaternion.copy(this._qA).multiply(this._qY).multiply(this._qR);

    if (ps.state === 'crash') {
      if (ps.events.crashed) {
        this.tumbleAxis.set(Math.random() - 0.5, 0.3, Math.random() - 0.5).normalize();
        this.tumbleRate = 9 + ps.speed * 0.4;
      }
      this.tumbleRate = damp(this.tumbleRate, 0, 2.2, dt);
      this._qT.setFromAxisAngle(this.tumbleAxis, this.tumbleRate * dt);
      this.tumble.premultiply(this._qT);
      this.root.quaternion.multiply(this.tumble);
    } else if (this.tumbleRate !== 0) {
      this.reset();
    }
  }

  dispose() {
    this.root.removeFromParent();
    for (const geo of Object.values(this.geos)) geo.dispose();
  }
}
