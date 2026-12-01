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
    // Board dive (see PHYS.proneMinHeight): only when folding the wings high up.
    this.prone = !!(arg && arg.prone);
    // Folding the wings mid-flight continues the same air: keep its clock and launch.
    if (arg && arg.resume) {
      this.announced = true;
      return;
    }
    this.p.airTime = 0;
    this.p.airPeak = 0;
    this.announced = false;
    this.p.maybeTrick(arg.kicker || 0); // every jump, pressed or launched off a lip // after the hang flag: the prediction uses it
  }

  step(dt, steer) {
    const p = this.p;
    const hf = p.hf;
    p.airTime += dt;
    if (p.trickLeft > 0) p.trickLeft = Math.max(0, p.trickLeft - dt);
    // Report the launch once the air is long enough to matter (bumps stay silent).
    if (!this.announced && (this.ollie || p.airTime > PHYS.microAir)) {
      p.events.launched = true;
      this.announced = true;
    }

    // Close to the snow the diver gets up into a squat: from there it is a plain air.
    if (this.prone) {
      const above = p.heightAbove();
      const t = p.timeToGround(above);
      if (t < PHYS.proneRise[0] || above < PHYS.proneRise[1]) {
        this.prone = false;
        p.events.proneRise = true;
      }
    }
    if (this.prone) {
      this.dive(dt, steer);
      if (landIfDown(p)) return;
      p.deflectOffProps();
      return;
    }

    // Light air control: rotate the horizontal velocity.
    let hs = Math.hypot(p.vel.x, p.vel.z);
    hs *= 1 - PHYS.airDrag * hs * dt;
    hs += p.nitroPush(hs) * dt;
    p.heading = clamp(Math.atan2(p.vel.x, -p.vel.z) + steer * PHYS.airTurnRate * dt, -PHYS.wingMaxHeading, PHYS.wingMaxHeading); // wide: folding the wings mid-turn mustn't snap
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

    if (landIfDown(p)) return;
    p.deflectOffProps();
  }

  /** Board dive: the wingsuit's glider model with prone coefficients (see PHYS.prone*). */
  dive(dt, steer) {
    const p = this.p;
    const v = p.vel;
    let hs = Math.hypot(v.x, v.z);
    hs += PHYS.proneThrust * (1 - smoothstep(PHYS.proneThrustFade[0], PHYS.proneThrustFade[1], hs)) * dt;
    hs += p.nitroPush(hs) * dt;
    p.heading = clamp(Math.atan2(v.x, -v.z) + steer * PHYS.proneTurnRate * dt, -PHYS.wingMaxHeading, PHYS.wingMaxHeading);
    v.x = Math.sin(p.heading) * hs;
    v.z = -Math.cos(p.heading) * hs;
    glide(v, p.heading, p.fwd, PHYS.proneLift, PHYS.proneDrag, PHYS.proneMaxLift, 1, dt);
    v.y -= PHYS.g * PHYS.proneGravity * dt;
    p.pos.addScaledVector(v, dt);
  }
}

/**
 * Point-mass glider forces, shared by the wingsuit and the board dive: lift perpendicular
 * to the velocity in its vertical plane, drag against it, both ~ v^2. fwd > 0 dives
 * (less lift, a bit less drag), fwd < 0 flares. `scale` ramps both (wings filling) and
 * may cut lift alone via `liftCut` (the wingsuit's soft ceiling).
 */
export function glide(v, heading, fwd, kLift, kDrag, maxLift, scale, dt, liftCut = 1) {
  const sp = v.length();
  if (sp <= 0.5) return;
  const ux = v.x / sp;
  const uy = v.y / sp;
  const uz = v.z / sp;
  // Lift direction: world up with its component along the velocity removed.
  let lx = -uy * ux;
  let ly = 1 - uy * uy;
  let lz = -uy * uz;
  const ll = Math.hypot(lx, ly, lz);
  if (ll > 1e-4) {
    lx /= ll;
    ly /= ll;
    lz /= ll;
  } else {
    // Falling straight down: lift points along the heading and pulls us out.
    lx = Math.sin(heading);
    ly = 0;
    lz = -Math.cos(heading);
  }
  const dive = Math.max(0, fwd);
  const flare = Math.max(0, -fwd);
  const q = sp * sp * scale;
  const kL = kLift * (1 - PHYS.diveLift * dive + PHYS.flareLift * flare);
  // Drag eases off toward the top end (see PHYS.glideDragEase).
  const ease = 1 - PHYS.glideDragEase * smoothstep(PHYS.easeSpeed[0], PHYS.easeSpeed[1], sp);
  const kD = kDrag * (1 - PHYS.diveDrag * dive + PHYS.flareDrag * flare) * ease;
  let lift = Math.min(kL * q, maxLift * PHYS.g) * liftCut;
  // A full dive pushes the path down (negative lift); fade that out between ~70 and ~84
  // deg so it settles straight down instead of tipping over onto its back.
  if (lift < 0) lift *= smoothstep(0.1, 0.35, Math.hypot(ux, uz));
  const drag = kD * q;
  v.x += (lx * lift - ux * drag) * dt;
  v.y += (ly * lift - uy * drag) * dt;
  v.z += (lz * lift - uz * drag) * dt;
}

/**
 * Shared by every airborne state: if the body has reached the snow, land it (always
 * cleanly) and switch to ride. Returns true when it landed.
 */
export function landIfDown(p) {
  const hf = p.hf;
  const h = hf.height(p.pos.x, p.pos.z);
  if (p.pos.y > h) {
    if (p.pos.y - h > p.airPeak) p.airPeak = p.pos.y - h;
    return false;
  }
  p.pos.y = h;
  hf.normal(p.pos.x, p.pos.z, n);
  const vn = p.vel.dot(n);
  const impact = Math.max(0, -vn);
  const total = p.vel.length();
  // Keep the velocity component along the slope.
  p.vel.addScaledVector(n, -vn);
  const keep = p.airTime > PHYS.microAir ? PHYS.landingRetention : 1;
  p.speed = Math.min(Math.hypot(p.vel.x, p.vel.z) * keep, PHYS.overSpeed);
  if (p.airTime > PHYS.microAir) p.chargeNitro(); // a good jump charges the nitro (before wingTime clears)
  // Out of the wingsuit (flying, or folded into a dive) a steep dive swoops out along the
  // snow instead of stopping dead: keep at least diveCarry of the whole speed.
  if (p.wingTime > 0) p.speed = Math.min(Math.max(p.speed, PHYS.diveCarry * total), PHYS.overSpeed);
  // Coming down from the wingsuit throws you forward (see PHYS.wingLandBoost).
  if (p.wingTime > 0) {
    const boost = PHYS.wingLandBoost * smoothstep(PHYS.wingBoostTime[0], PHYS.wingBoostTime[1], p.wingTime);
    if (boost > 0.5) {
      const before = p.speed;
      p.speed = Math.max(before, Math.min(before + boost, PHYS.overSpeed));
      p.boostTime = PHYS.wingBoostHold;
      p.events.boost = p.speed - before;
    }
    p.wingTime = 0;
  }
  // Over the board's top speed (a dive, a boost): carry it, bleeding off with low drag.
  if (p.speed > p.maxSpeed()) p.boostTime = Math.max(p.boostTime, PHYS.wingBoostHold);
  p.heading = clamp(Math.atan2(p.vel.x, -p.vel.z), -PHYS.maxHeading, PHYS.maxHeading);
  p.normal.copy(n);
  if (p.airTime > PHYS.microAir) {
    p.events.landed = true;
    p.events.landImpact = impact;
  }
  p.setState('ride');
  return true;
}
