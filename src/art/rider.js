// §4 snowboarder: chunky, toy-like, rounded forms (puffy jacket, rounded helmet,
// oversized glossy goggles, twin-tip board). Lean follows the carve, tucks in the air,
// compresses on landing. Reads the player snapshot; never touches physics.
// Hierarchy: root (feet, ground-aligned + yaw + lean) -> body (crouch) -> upper (twist).
import * as THREE from 'three';
import { clamp, damp } from '../core/math.js';

const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);

export class Rider {
  constructor(scene, mats) {
    this.root = new THREE.Group();
    this.body = new THREE.Group();
    this.upper = new THREE.Group(); // shoulders twisted toward the nose, like a real rider
    this.upper.rotation.y = 0.5;
    this.root.add(this.body);
    this.body.add(this.upper);

    // Shared geometries (disposed in dispose()). Capsules give the rounded toy look.
    const board = new THREE.CapsuleGeometry(0.17, 1.2, 4, 10).rotateX(Math.PI / 2); // twin tip along z
    this.geos = {
      deck: board.clone().scale(1, 0.16, 1), // flatten thickness (y), keep length (z)
      base: board.clone().scale(1.03, 0.06, 1.02),
      leg: new THREE.CapsuleGeometry(0.11, 0.36, 3, 8),
      boot: new THREE.SphereGeometry(0.13, 8, 6).scale(1, 0.75, 1.15),
      torso: new THREE.CapsuleGeometry(0.24, 0.26, 4, 10).scale(0.85, 1, 1.05),
      arm: new THREE.CapsuleGeometry(0.09, 0.32, 3, 8).rotateX(Math.PI / 2),
      mitt: new THREE.SphereGeometry(0.1, 8, 6),
      head: new THREE.SphereGeometry(0.2, 12, 9),
      goggles: new THREE.CapsuleGeometry(0.075, 0.2, 3, 8).rotateX(Math.PI / 2),
    };
    board.dispose();
    const g = this.geos;
    const part = (geo, mat, x, y, z, parent) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      parent.add(m);
      return m;
    };
    part(g.deck, mats.board, 0, 0.06, 0, this.root);
    part(g.base, mats.boardBase, 0, 0.035, 0, this.root);
    // Stance is sideways: board along local z, rider faces +x.
    part(g.boot, mats.pants, 0, 0.13, -0.24, this.body);
    part(g.boot, mats.pants, 0, 0.13, 0.24, this.body);
    part(g.leg, mats.pants, 0, 0.42, -0.22, this.body);
    part(g.leg, mats.pants, 0, 0.42, 0.22, this.body);
    part(g.torso, mats.jacket, 0.02, 0.92, 0, this.upper);
    part(g.arm, mats.jacket, 0, 1.0, -0.42, this.upper).rotation.x = -0.35;
    part(g.arm, mats.jacket, 0, 1.0, 0.42, this.upper).rotation.x = 0.35;
    part(g.mitt, mats.pants, 0, 0.92, -0.62, this.upper);
    part(g.mitt, mats.pants, 0, 0.92, 0.62, this.upper);
    part(g.head, mats.helmet, 0.03, 1.38, 0, this.upper);
    part(g.goggles, mats.visor, 0.18, 1.39, 0, this.upper);
    scene.add(this.root);

    this.up = new THREE.Vector3(0, 1, 0);
    this.lean = 0;
    this.crouch = 0;
    this._qA = new THREE.Quaternion();
    this._qY = new THREE.Quaternion();
    this._qR = new THREE.Quaternion();
  }

  reset() {
    this.up.set(0, 1, 0);
    this.lean = 0;
    this.crouch = 0;
  }

  update(dt, ps) {
    this.root.position.copy(ps.position);

    const grounded = ps.state === 'ride';
    this.up.lerp(grounded ? ps.normal : Y, 1 - Math.exp(-14 * dt)).normalize();

    const carve = grounded ? -ps.steer * clamp(ps.speedFrac * 1.6, 0, 1) * 0.5 : 0;
    this.lean = damp(this.lean, carve, 10, dt);

    // Crouch: deeper with speed and carving; tucked in the air; compression on landing
    // scaled by how hard the landing was.
    let c = 0.12 + 0.1 * ps.speedFrac + 0.12 * Math.abs(ps.steer);
    if (ps.state === 'air') c = 0.34;
    if (ps.events.landed) this.crouch = clamp(0.3 + ps.events.landImpact * 0.04, 0.3, 0.7);
    this.crouch = damp(this.crouch, c, 7, dt);
    this.body.position.y = -this.crouch * 0.35;
    this.body.scale.y = 1 - this.crouch * 0.25;

    this._qA.setFromUnitVectors(Y, this.up);
    this._qY.setFromAxisAngle(Y, -ps.heading);
    this._qR.setFromAxisAngle(Z, this.lean);
    this.root.quaternion.copy(this._qA).multiply(this._qY).multiply(this._qR);
  }

  dispose() {
    this.root.removeFromParent();
    for (const geo of Object.values(this.geos)) geo.dispose();
  }
}
