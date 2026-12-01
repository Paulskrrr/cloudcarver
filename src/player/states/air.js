// AIR: ballistic flight. Every landing succeeds: the velocity is projected onto the
// slope and the impact (speed along the slope normal) only drives landing feedback.
import * as THREE from 'three';
import { PHYS } from '../../config.js';
import { clamp, smoothstep } from '../../core/math.js';

const n = new THREE.Vector3();

export class AirState {
  constructor(player) {
    this.p = player;
    this.ollie = false;
  }

  enter(arg) {
    this.ollie = !!(arg && arg.ollie);
    this.hang = !!(arg && arg.hang);
    this.p.airTime = 0;
    this.announced = false;
  }

  step(dt, steer) {
    const p = this.p;
    const hf = p.hf;
    p.airTime += dt;
    // Report the launch once the air is long enough to matter (bumps stay silent).
    if (!this.announced && (this.ollie || p.airTime > PHYS.microAir)) {
      p.events.launched = true;
      this.announced = true;
    }

    // Light air control: rotate the horizontal velocity.
    let hs = Math.hypot(p.vel.x, p.vel.z);
    hs *= 1 - PHYS.airDrag * hs * dt;
    p.heading = clamp(Math.atan2(p.vel.x, -p.vel.z) + steer * PHYS.airTurnRate * dt, -PHYS.maxHeading, PHYS.maxHeading);
    p.vel.x = Math.sin(p.heading) * hs;
    p.vel.z = -Math.cos(p.heading) * hs;
    let g = PHYS.g;
    if (this.hang && p.airTime > PHYS.hangMax) this.hang = false;
    if (this.hang) {
      // Float near the top: relative to the slope underneath, not to the horizon, so a
      // pop on a steep run hangs at its own apex too.
      const grad = hf.gradient(p.pos.x, p.pos.z, p._grad);
      const rel = p.vel.y - (grad.x * p.vel.x + grad.z * p.vel.z);
      if (rel < -PHYS.hangBand) this.hang = false; // past the top and falling: done floating
      else g *= 1 - (1 - PHYS.hangGravity) * (1 - smoothstep(0, PHYS.hangBand, Math.abs(rel)));
    }
    p.vel.y -= g * dt;

    p.pos.addScaledVector(p.vel, dt);

    const h = hf.height(p.pos.x, p.pos.z);
    if (p.pos.y <= h) {
      p.pos.y = h;
      hf.normal(p.pos.x, p.pos.z, n);
      const vn = p.vel.dot(n);
      const impact = Math.max(0, -vn);
      // Keep the velocity component along the slope.
      p.vel.addScaledVector(n, -vn);
      const keep = p.airTime > PHYS.microAir ? PHYS.landingRetention : 1;
      p.speed = Math.hypot(p.vel.x, p.vel.z) * keep;
      p.heading = clamp(Math.atan2(p.vel.x, -p.vel.z), -PHYS.maxHeading, PHYS.maxHeading);
      p.normal.copy(n);
      if (p.airTime > PHYS.microAir) {
        p.events.landed = true;
        p.events.landImpact = impact;
      }
      p.setState('ride');
      return;
    }
    p.deflectOffProps();
  }
}
