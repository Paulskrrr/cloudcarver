// §5 dynamic camera: spring-damped third-person follow with a subtle horizontal sway
// into the carve and a FOV expansion with speed (CAMERA.fovBoost, then fovRush toward
// the top end). Never dips under the snow, and keeps the base horizontal FOV between
// CAMERA.minHFov and maxHFov so wide landscape phones don't go fisheye and narrow
// windows don't tunnel.
import * as THREE from 'three';
import { CAMERA } from '../config.js';
import { clamp, damp, dampAngle, smoothstep } from '../core/math.js';

/**
 * Semi-implicit spring step. zeta < 1 gives a soft, slightly lively follow. vff is the
 * target velocity fed forward: the spring then lags by (target speed - vff) only.
 */
function spring(state, axis, target, k, zeta, dt, vff = 0) {
  const v = state.v[axis];
  const a = k * (target - state.p[axis]) + 2 * zeta * Math.sqrt(k) * (vff - v);
  state.v[axis] = v + a * dt;
  state.p[axis] += state.v[axis] * dt;
}

export class ChaseCamera {
  constructor(camera, heightfield) {
    this.camera = camera;
    this.hf = heightfield;
    this.yaw = 0;
    this.sway = 0;
    this.fov = CAMERA.fovBase;
    this.baseFov = CAMERA.fovBase;
    this.lift = 0;
    this.wing = 0;
    this.dive = 0;
    this.rush = 0;
    this.kick = 0;
    this.t = 0;
    this.look = new THREE.Vector3();
    this.s = { p: new THREE.Vector3(), v: new THREE.Vector3() };
    this._desired = new THREE.Vector3();
    this._target = new THREE.Vector3();
  }

  /** Aspect-aware framing: clamp the horizontal FOV into [minHFov, maxHFov]. */
  setAspect(aspect) {
    const rad = Math.PI / 180;
    const vForH = (hDeg) => (2 * Math.atan(Math.tan((hDeg * rad) / 2) / aspect)) / rad;
    const v = Math.min(Math.max(CAMERA.fovBase, vForH(CAMERA.minHFov)), vForH(CAMERA.maxHFov));
    this.baseFov = clamp(v, 30, CAMERA.maxFov - CAMERA.fovBoost * 1.25);
    this.lift = aspect < 1 ? CAMERA.portraitLift * (1 - aspect) : 0;
  }

  snap(ps) {
    this.yaw = ps.heading;
    this.sway = 0;
    this.wing = 0;
    this.dive = 0;
    this.rush = 0;
    this.kick = 0;
    this.computeDesired(ps, 0);
    this.s.p.copy(this._desired);
    this.s.v.set(0, 0, 0);
    this.camera.position.copy(this._desired);
    this.look.copy(ps.position).y += 1;
    this.fov = this.baseFov;
    this.update(0, ps);
  }

  computeDesired(ps, sf) {
    const dx = Math.sin(this.yaw);
    const dz = -Math.cos(this.yaw);
    const dist = CAMERA.dist + CAMERA.distBoost * sf + CAMERA.wingDist * this.wing - CAMERA.rushDist * this.rush;
    const height = CAMERA.height + CAMERA.heightBoost * sf + this.lift + CAMERA.wingHeight * this.wing;
    // Sway: slide sideways toward the outside of the carve (right vector = (-dz, dx)).
    const side = this.sway * CAMERA.swayDist;
    this._desired.set(
      ps.position.x - dx * dist - dz * side,
      ps.position.y + height,
      ps.position.z - dz * dist + dx * side,
    );
    // Uphill behind the rider the snow is higher: keep the height relative to the ground there.
    const gh = this.hf.height(this._desired.x, this._desired.z);
    this._desired.y = Math.max(this._desired.y, gh + height * 0.8);
  }

  update(dt, ps) {
    const cam = this.camera;
    const sf = clamp(ps.speedFrac, 0, 1);

    // Follow the direction of travel (not the raw board heading) so steering doesn't whip the view.
    const hs = Math.hypot(ps.velocity.x, ps.velocity.z);
    const travelYaw = hs > 1 ? Math.atan2(ps.velocity.x, -ps.velocity.z) : ps.heading;
    this.yaw = dampAngle(this.yaw, travelYaw * 0.85, 3.5, dt);
    this.sway = damp(this.sway, ps.state === 'ride' ? -ps.steer * sf : 0, 2.5, dt);
    // Ease out to show the wings and the ground below. The board dive instead pulls in
    // close behind (less follow lag, see CAMERA.diveLagSpeed) to show the speed.
    this.wing = damp(this.wing, ps.wing, 1.5, dt);
    this.dive = damp(this.dive, ps.prone ? 1 : 0, 1.2, dt);
    this.rush = damp(this.rush, ps.rush, 2.5, dt);
    if (ps.events.ring) this.kick = 1; // a boost ring: FOV pops wide, then settles
    this.kick = damp(this.kick, 0, 3.5, dt);
    this.t += dt;

    this.computeDesired(ps, sf);
    if (dt > 0) {
      // Split long frames so the spring stays stable.
      const steps = dt > 1 / 45 ? 2 : 1;
      const h = dt / steps;
      // The spring's lag grows with speed. Past CAMERA.lagSpeed, feed the excess speed
      // forward so the rider never shrinks into the distance on a dive.
      const v = ps.velocity;
      const sp = v.length();
      const lag = CAMERA.lagSpeed + (CAMERA.diveLagSpeed - CAMERA.lagSpeed) * this.dive;
      const ff = sp > lag ? (sp - lag) / sp : 0;
      for (let i = 0; i < steps; i++) {
        spring(this.s, 'x', this._desired.x, CAMERA.springK, CAMERA.springZeta, h, v.x * ff);
        spring(this.s, 'z', this._desired.z, CAMERA.springK, CAMERA.springZeta, h, v.z * ff);
        spring(this.s, 'y', this._desired.y, CAMERA.springK * 0.7, CAMERA.springZeta, h, v.y * ff);
      }
    }
    cam.position.copy(this.s.p);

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
    if (cam.position.y < floor) {
      cam.position.y = floor;
      this.s.p.y = floor;
      this.s.v.y = Math.max(0, this.s.v.y);
    }

    // Look a little ahead of the rider, with a hint of roll into the sway.
    const ahead = 4 + 4 * sf;
    this._target.set(p.x + Math.sin(this.yaw) * ahead, p.y + 0.9, p.z - Math.cos(this.yaw) * ahead);
    if (dt === 0) this.look.copy(this._target);
    else this.look.lerp(this._target, 1 - Math.exp(-12 * dt));
    // Buffeting at high speed: a small, irregular wobble of position and roll.
    const buf = smoothstep(CAMERA.buffetSpeed[0], CAMERA.buffetSpeed[1], ps.speed);
    let roll = 0;
    if (buf > 0) {
      const t = this.t;
      const a = CAMERA.buffet * buf;
      cam.position.x += a * (Math.sin(t * 13.1) + 0.6 * Math.sin(t * 29.7 + 1.3));
      cam.position.y += a * (Math.sin(t * 17.3 + 0.7) + 0.5 * Math.sin(t * 37.1));
      roll = CAMERA.buffetRoll * buf * (Math.sin(t * 11.3 + 2.1) + 0.5 * Math.sin(t * 23.9));
    }
    cam.lookAt(this.look);
    cam.rotateZ(this.sway * CAMERA.swayRoll + roll);

    // Speed FOV: +0..fovBoost degrees up to refTopSpeed, and a little more past it (a
    // tuck runs ~35% faster), so going beyond the old top speed still reads. From there
    // the rush adds up to fovRush more, all the way to the top end.
    const fovSf = clamp(ps.speedFrac, 0, 1.25);
    const rushFov = CAMERA.fovRush * Math.min(1, this.baseFov / CAMERA.fovBase) * this.rush;
    const fov = Math.min(CAMERA.maxFov, this.baseFov + CAMERA.fovBoost * fovSf + rushFov);
    this.fov = damp(this.fov, fov, 3, dt);
    const shown = this.fov + 9 * this.kick * this.kick; // the ring pop rides on top, undamped
    if (Math.abs(cam.fov - shown) > 0.01) {
      cam.fov = shown;
      cam.updateProjectionMatrix();
    }
  }
}
