// Chase camera: smooths toward a point behind and above the rider, never dips
// under the snow, and widens its FOV with speed (art step 4: speed FOV).
import * as THREE from 'three';
import { CAMERA } from '../config.js';
import { clamp, damp, dampAngle } from '../core/math.js';

export class ChaseCamera {
  constructor(camera, heightfield) {
    this.camera = camera;
    this.hf = heightfield;
    this.yaw = 0;
    this.fov = CAMERA.fovBase;
    this.look = new THREE.Vector3();
    this.baseFov = CAMERA.fovBase;
    this.lift = 0;
    this._desired = new THREE.Vector3();
    this._target = new THREE.Vector3();
  }

  /** Aspect-aware framing: keep a minimum horizontal FOV on portrait screens. */
  setAspect(aspect) {
    const rad = Math.PI / 180;
    const vForH = (2 * Math.atan(Math.tan((CAMERA.minHFov * rad) / 2) / aspect)) / rad;
    this.baseFov = clamp(Math.max(CAMERA.fovBase, vForH), CAMERA.fovBase, CAMERA.maxFov - CAMERA.fovBoost);
    this.lift = aspect < 1 ? CAMERA.portraitLift * (1 - aspect) : 0;
  }

  snap(ps) {
    this.yaw = ps.heading;
    this.computeDesired(ps, 0);
    this.camera.position.copy(this._desired);
    this.look.copy(ps.position).y += 1;
    this.fov = this.baseFov;
    this.update(0, ps);
  }

  computeDesired(ps, sf) {
    const dx = Math.sin(this.yaw);
    const dz = -Math.cos(this.yaw);
    const dist = CAMERA.dist + CAMERA.distBoost * sf;
    const height = CAMERA.height + CAMERA.heightBoost * sf + this.lift;
    this._desired.set(ps.position.x - dx * dist, ps.position.y + height, ps.position.z - dz * dist);
    // Uphill behind the rider the snow is higher: keep the height relative to the ground there.
    const gh = this.hf.height(this._desired.x, this._desired.z);
    this._desired.y = Math.max(this._desired.y, gh + height * 0.8);
  }

  update(dt, ps) {
    const cam = this.camera;
    const crashed = ps.state === 'crash';
    const sf = clamp(ps.speedFrac, 0, 1);

    // Follow the direction of travel (not the raw board heading) so steering doesn't whip the view.
    if (!crashed) {
      const hs = Math.hypot(ps.velocity.x, ps.velocity.z);
      const travelYaw = hs > 1 ? Math.atan2(ps.velocity.x, -ps.velocity.z) : ps.heading;
      this.yaw = dampAngle(this.yaw, travelYaw * 0.85, 3.5, dt);
    }

    this.computeDesired(ps, sf);
    const k = crashed ? 2 : 7;
    cam.position.x = damp(cam.position.x, this._desired.x, k, dt);
    cam.position.z = damp(cam.position.z, this._desired.z, k, dt);
    cam.position.y = damp(cam.position.y, this._desired.y, k * 0.8, dt);

    // Never clip: stay above the snow at the camera and along the sight line.
    const p = ps.position;
    let floor = this.hf.height(cam.position.x, cam.position.z) + CAMERA.minClearance;
    for (let i = 1; i <= 2; i++) {
      const t = i / 3;
      const x = cam.position.x + (p.x - cam.position.x) * t;
      const z = cam.position.z + (p.z - cam.position.z) * t;
      const lineY = cam.position.y + (p.y + 1 - cam.position.y) * t;
      const ground = this.hf.height(x, z) + 0.4;
      if (ground > lineY) floor = Math.max(floor, cam.position.y + (ground - lineY) / (1 - t));
    }
    if (cam.position.y < floor) cam.position.y = floor;

    // Look a little ahead of the rider.
    const ahead = crashed ? 0 : 4 + 4 * sf;
    this._target.set(p.x + Math.sin(this.yaw) * ahead, p.y + 0.9, p.z - Math.cos(this.yaw) * ahead);
    if (dt === 0) this.look.copy(this._target);
    else this.look.lerp(this._target, 1 - Math.exp(-12 * dt));
    cam.lookAt(this.look);

    // Speed FOV
    const fovTarget = this.baseFov + CAMERA.fovBoost * (crashed ? 0 : sf * sf);
    this.fov = damp(this.fov, fovTarget, 3, dt);
    if (Math.abs(cam.fov - this.fov) > 0.01) {
      cam.fov = this.fov;
      cam.updateProjectionMatrix();
    }
  }
}
