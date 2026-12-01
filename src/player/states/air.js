// AIR: ballistic flight. Landing compares the impact speed along the slope normal
// against PHYS.crashImpact: land on a matching slope and you keep your speed.
import * as THREE from 'three';
import { PHYS } from '../../config.js';
import { clamp } from '../../core/math.js';

const n = new THREE.Vector3();

export class AirState {
  constructor(player) {
    this.p = player;
    this.ollie = false;
  }

  enter(arg) {
    this.ollie = !!(arg && arg.ollie);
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
    p.vel.y -= PHYS.g * dt;

    p.pos.addScaledVector(p.vel, dt);

    const h = hf.height(p.pos.x, p.pos.z);
    if (p.pos.y <= h) {
      p.pos.y = h;
      hf.normal(p.pos.x, p.pos.z, n);
      const vn = p.vel.dot(n);
      const impact = -vn;
      if (impact > PHYS.crashImpact) {
        p.normal.copy(n);
        p.setState('crash', { reason: 'landing', impact });
        return;
      }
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
    p.checkObstacles();
  }
}
