// WINGSUIT: gliding flight. Entered from the air (or from the snow with a pop) with
// Q / the wing button, left with the same key or by touching down.
//
// The rider is a point-mass glider. Lift acts perpendicular to the velocity, in the
// vertical plane that contains it (so it points straight up in level flight and
// forward out of a steep dive: dropping off a cliff swoops into a glide on its own).
// Drag acts against the velocity. Both scale with v^2 and ramp in while the wings
// fill. Steering turns the flight path; W / S dive or flare (angle of attack).
// Landing works like any other air: it always sticks.
import { PHYS } from '../../config.js';
import { clamp, smoothstep } from '../../core/math.js';
import { glide, landIfDown } from './air.js';

export class WingsuitState {
  constructor(player) {
    this.p = player;
    this.open = 0;
  }

  enter() {
    this.open = 0;
    this.p.events.wingOpen = true;
  }

  exit() {
    this.open = 0;
  }

  step(dt, steer) {
    const p = this.p;
    const v = p.vel;
    p.airTime += dt;
    p.wingTime += dt;
    this.open = Math.min(1, this.open + dt / PHYS.wingOpenTime);

    // Steering banks the flight path: rotate the horizontal velocity.
    const hs = Math.hypot(v.x, v.z);
    p.heading = clamp(Math.atan2(v.x, -v.z) + steer * PHYS.wingTurnRate * dt, -PHYS.wingMaxHeading, PHYS.wingMaxHeading);
    v.x = Math.sin(p.heading) * hs;
    v.z = -Math.cos(p.heading) * hs;

    // Soft ceiling: lift fades well above the snow (see PHYS.wingCeiling).
    const above = p.pos.y - p.hf.height(p.pos.x, p.pos.z);
    const ceil = 1 - PHYS.wingCeilingCut * smoothstep(PHYS.wingCeiling[0], PHYS.wingCeiling[1], above);
    glide(v, p.heading, p.fwd, PHYS.wingLift, PHYS.wingDrag, PHYS.wingMaxLift, this.open, dt, ceil);
    v.y -= PHYS.g * dt;
    // Pushes along the flight path: the dive rush and the nitro jets.
    const sp = v.length();
    if (sp > 0.5) v.multiplyScalar(1 + ((this.diveRush(sp, -v.y / sp) + p.nitroPush(sp)) * dt) / sp);

    p.pos.addScaledVector(v, dt);
    if (landIfDown(p)) return;
    p.deflectOffProps();
  }

  /** m/s^2 of extra push while diving (PHYS.diveRush). down: 0 level .. 1 straight down. */
  diveRush(speed, down) {
    const dive = Math.max(0, this.p.fwd) * Math.max(0, down) * this.open;
    if (dive <= 0) return 0;
    const [i0, i1] = PHYS.diveRushIn;
    const [o0, o1] = PHYS.diveRushOut;
    return PHYS.diveRush * dive * smoothstep(i0, i1, speed) * (1 - smoothstep(o0, o1, speed));
  }
}
