// RIDE: board on the snow. Speed = slope gravity - drag - carving cost.
// Goes airborne when the ground falls away faster than gravity can pull us down.
import { PHYS } from '../../config.js';
import { clamp, lerp, smoothstep, wrapAngle } from '../../core/math.js';

export class RideState {
  constructor(player) {
    this.p = player;
  }

  enter() {}

  step(dt, steer, action) {
    const p = this.p;
    const hf = p.hf;
    const g = PHYS.g;
    const grad = hf.gradient(p.pos.x, p.pos.z, p._grad);

    // Along-track acceleration (horizontal component of g*sin(slope)).
    const ux = Math.sin(p.heading);
    const uz = -Math.cos(p.heading);
    const s = grad.x * ux + grad.z * uz;
    const v = p.speed;
    let a = (-g * s) / (1 + s * s);
    hf.groundAt(-p.pos.z); // groomed / powder / moguls: subtle drag and grip multipliers
    a -= (PHYS.dragLin * v + PHYS.dragQuad * v * v) * hf.groundDrag;
    a -= PHYS.turnDrag * Math.abs(steer) * v;
    p.speed = clamp(v + a * dt, 0, PHYS.maxSpeed);

    // Steering, plus gravity swinging the nose toward the fall line.
    // Climbing slowly (holding into a wall, up a bank), the board loses its edge: steering
    // fades and gravity swings the nose back downhill, so the rider can never stall.
    const auth = s > 0 ? smoothstep(PHYS.stallSpeed, PHYS.stallSpeed + 6, v) : 1;
    const sf = clamp(v / PHYS.refTopSpeed, 0, 1);
    p.heading += steer * auth * lerp(PHYS.turnRateLow, PHYS.turnRateHigh, sf) * hf.groundGrip * dt;
    const gl = Math.hypot(grad.x, grad.z);
    if (gl > 1e-4) {
      const fallYaw = Math.atan2(-grad.x, grad.z);
      const pull = PHYS.fallLinePull * (1 + 2 * (1 - auth)); // and pulls harder when stalling
      p.heading += pull * Math.sin(wrapAngle(fallYaw - p.heading)) * gl * (1 - 0.6 * Math.abs(steer) * auth) * dt;
    }
    p.heading = clamp(p.heading, -PHYS.maxHeading, PHYS.maxHeading);

    // Rock faces (cliff and ledge edges seen from below) are walls, not ramps: if the
    // ground ahead climbs steeper than PHYS.wallSlope, glance off along the face
    // (keeping the speed) instead of riding up it and being flung into the sky.
    const climb = grad.x * Math.sin(p.heading) - grad.z * Math.cos(p.heading);
    if (climb > PHYS.wallSlope && gl > 1e-4) {
      const nx = grad.x / gl; // uphill direction
      const nz = grad.z / gl;
      let tx = -nz; // contour direction; pick the one that heads downhill (-z)
      let tz = nx;
      if (tz > 0) {
        tx = -tx;
        tz = -tz;
      }
      p.heading = clamp(Math.atan2(tx, -tz), -PHYS.maxHeading, PHYS.maxHeading);
      p.events.bumped = true;
      p.noteContact(); // a face plus a prop at its foot can pin the rider: see Player.noteContact
    }

    const vx = Math.sin(p.heading) * p.speed;
    const vz = -Math.cos(p.heading) * p.speed;
    const vyGround = grad.x * vx + grad.z * vz;

    if (action) {
      p.vel.set(vx, vyGround + PHYS.ollieImpulse, vz);
      p.events.ollie = true;
      p.setState('air', { ollie: true });
      return;
    }

    p.pos.x += vx * dt;
    p.pos.z += vz * dt;
    const hNew = hf.height(p.pos.x, p.pos.z);
    // Where would a free body be? If above the new ground, the ground dropped away: launch.
    const yBall = p.pos.y + vyGround * dt - 0.5 * g * dt * dt;
    if (yBall > hNew + PHYS.launchEps) {
      p.pos.y = yBall;
      p.vel.set(vx, vyGround - g * dt, vz);
      p.setState('air', { ollie: false });
      return;
    }
    p.pos.y = hNew;
    p.vel.set(vx, vyGround, vz);
    if (p.deflectOffProps()) p.pos.y = hf.height(p.pos.x, p.pos.z);
    hf.normal(p.pos.x, p.pos.z, p.normal);
  }
}
