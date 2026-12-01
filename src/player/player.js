// Player = physics body + state machine. States live in ./states and share this
// object's data: ride (on the snow), air (ballistic) and wingsuit (gliding). Adding a
// parachute later means adding a state class and a transition into it, nothing else.
//
// Cloudcarver is a calm runner: there is no fail state. Landings always succeed and
// props deflect the rider instead of stopping the run.
import * as THREE from 'three';
import { PHYS } from '../config.js';
import { clamp } from '../core/math.js';
import { RideState } from './states/ride.js';
import { AirState } from './states/air.js';
import { WingsuitState } from './states/wingsuit.js';

export class Player {
  constructor(heightfield, obstacles) {
    this.hf = heightfield;
    this.obstacles = obstacles;

    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.normal = new THREE.Vector3(0, 1, 0);
    this.heading = 0; // yaw from straight downhill (-z); + = toward +x
    this.speed = 0; // horizontal speed while riding
    this.steer = 0;
    this.fwd = 0; // W / S axis: + tuck / dive, - brake / flare
    this.airTime = 0;
    this.wingTime = 0; // s in the wingsuit during the current air (landing boost)
    this.boostTime = 0; // s left of the landing boost's low drag
    this.stateTime = 0;
    this.startD = 0;
    this.pendingAction = false;
    this.pendingWing = false;
    this.acc = 0;
    this._grad = { x: 0, z: 0 };
    this._push = { x: 0, z: 0 };
    this.touching = false;
    this.touchTime = 0;
    this.freeTime = 0;
    this.ghost = 0;
    this.nitro = 0; // 0..1 charge (see PHYS.nitro*)
    this.nitroTime = 0; // s left of a nitro burn
    this.airPeak = 0; // m: highest above the snow during the current air

    this.events = { launched: false, landed: false, landImpact: 0, ollie: false, bumped: false, wingOpen: false, wingClose: false, proneRise: false, boost: 0, nitroGain: 0, nitroStart: false };

    this.states = {
      ride: new RideState(this),
      air: new AirState(this),
      wingsuit: new WingsuitState(this),
    };
    this.state = null;
    this.stateName = '';

    /** Read-only snapshot for visuals: update(dt, playerState). */
    this.snapshot = {
      state: 'ride',
      position: this.pos,
      velocity: this.vel,
      normal: this.normal,
      heading: 0,
      steer: 0,
      fwd: 0,
      speed: 0,
      speedFrac: 0,
      grounded: true,
      wing: 0, // 0..1: how far the wingsuit is open (0 unless gliding)
      prone: false, // board dive: lying flat on the board
      nitro: 0, // 0..1 charge
      nitroBurn: 0, // 0..1 of the burn left (0 when not burning)
      above: 0, // m above the snow (0 while riding)
      tImpact: 99, // s until the current air reaches the snow (estimate)
      airTime: 0,
      stateTime: 0,
      distance: 0,
      events: this.events,
    };
  }

  reset(d = 0) {
    const x = this.hf.centerX(d);
    const z = -d;
    this.pos.set(x, this.hf.height(x, z), z);
    this.heading = 0;
    this.speed = PHYS.startSpeed;
    this.vel.set(0, 0, -this.speed);
    this.steer = 0;
    this.startD = d;
    this.acc = 0;
    this.touching = false;
    this.touchTime = 0;
    this.freeTime = 0;
    this.ghost = 0;
    this.pendingAction = false;
    this.pendingWing = false;
    this.wingTime = 0;
    this.boostTime = 0;
    this.nitro = 0;
    this.nitroTime = 0;
    this.airPeak = 0;
    this.hf.normal(x, z, this.normal);
    this.setState('ride');
    this.clearEvents();
    this.writeSnapshot();
  }

  setState(name, arg) {
    if (this.state && this.state.exit) this.state.exit();
    this.state = this.states[name];
    this.stateName = name;
    this.stateTime = 0;
    this.state.enter(arg);
  }

  clearEvents() {
    const e = this.events;
    e.launched = e.landed = e.ollie = e.bumped = e.wingOpen = e.wingClose = e.proneRise = false;
    e.landImpact = 0;
    e.boost = 0;
    e.nitroGain = 0;
    e.nitroStart = false;
  }

  /**
   * Advance with fixed physics steps.
   * controls = { steer: -1..1, fwd: -1..1, action: bool, wing: bool, nitro: bool }
   * (action, wing and nitro are one-shots; states read this.fwd)
   */
  update(dt, controls) {
    this.clearEvents();
    if (controls.nitro && this.nitro >= 1 && this.nitroTime <= 0) {
      this.nitro = 0;
      this.nitroTime = PHYS.nitroTime;
      this.events.nitroStart = true;
    }
    if (controls.action) this.pendingAction = true;
    if (controls.wing) this.pendingWing = true;
    this.acc += dt;
    let n = 0;
    while (this.acc >= PHYS.dt && n < PHYS.maxSubsteps) {
      const action = this.pendingAction;
      this.pendingAction = false;
      this.steer = controls.steer;
      this.fwd = controls.fwd || 0;
      if (this.pendingWing) {
        this.pendingWing = false;
        if (this.toggleWing()) {
          this.stateTime += PHYS.dt;
          this.acc -= PHYS.dt;
          n++;
          continue;
        }
      }
      this.state.step(PHYS.dt, controls.steer, action);
      if (this.nitroTime > 0) {
        this.nitroTime -= PHYS.dt;
        // Burnt out over the board's top speed: carry it with the low drag (see RideState).
        if (this.nitroTime <= 0) this.boostTime = Math.max(this.boostTime, PHYS.wingBoostHold);
      }
      this.stateTime += PHYS.dt;
      this.acc -= PHYS.dt;
      n++;
    }
    if (n === PHYS.maxSubsteps) this.acc = 0; // fell too far behind: drop time instead of spiralling
    this.writeSnapshot();
  }

  /**
   * Wingsuit key: open the wings in the air, fold them in flight. On the snow it pops an
   * ollie and opens them straight away. Returns true if that took this physics step.
   */
  toggleWing() {
    if (this.stateName === 'wingsuit') {
      this.events.wingClose = true;
      this.setState('air', { resume: true, prone: this.heightAbove() > PHYS.proneMinHeight });
      return false; // the air state flies this step
    }
    const fromSnow = this.stateName === 'ride';
    if (fromSnow) this.state.step(PHYS.dt, this.steer, true); // the ollie step: sets the pop, leaves us in 'air'
    this.setState('wingsuit');
    return fromSnow;
  }

  /**
   * Counts time in contact with props or rock faces (RideState calls this when it
   * glances off a face). Two props, or a prop at the foot of a face, can form a pocket
   * whose pushes cancel, and contact there flickers on and off from step to step. So the
   * timer survives gaps shorter than PHYS.contactGap, and anything longer than
   * PHYS.wedgeTime is a wedge: props are ghosted for PHYS.ghostTime and the rider slides out.
   */
  noteContact() {
    this.freeTime = 0;
    this.touchTime += PHYS.dt;
    if (this.touchTime > PHYS.wedgeTime) {
      this.ghost = PHYS.ghostTime;
      this.touchTime = 0;
    }
  }

  /**
   * Called by states after moving. If the rider overlaps a tree or rock, push them out
   * and keep only the velocity that slides along it: a glancing nudge, never a stop.
   */
  deflectOffProps() {
    const n = this._push;
    if (this.ghost > 0) {
      // Escaping a pocket between props: pass through for a moment.
      this.ghost -= PHYS.dt;
      this.touching = false;
      return false;
    }
    if (!this.obstacles || !this.obstacles.resolve(this.pos, PHYS.riderRadius, n)) {
      this.touching = false;
      this.freeTime += PHYS.dt;
      if (this.freeTime > PHYS.contactGap) this.touchTime = 0;
      return false;
    }
    this.noteContact();
    const hs0 = Math.hypot(this.vel.x, this.vel.z);
    const vn = this.vel.x * n.x + this.vel.z * n.z;
    if (vn < 0) {
      // Redirect along the prop's tangent, keeping the speed. A near head-on hit
      // would leave almost nothing tangential, so pick the side the push points to.
      let tx = this.vel.x - vn * n.x;
      let tz = this.vel.z - vn * n.z;
      let tl = Math.hypot(tx, tz);
      if (tl < 0.3 * hs0) {
        const side = n.x >= 0 ? 1 : -1;
        tx = -n.z * side;
        tz = n.x * side;
        if (tz > 0) { tx = -tx; tz = -tz; } // always the downhill-facing tangent
        tl = 1;
      }
      this.vel.x = (tx / tl) * hs0;
      this.vel.z = (tz / tl) * hs0;
    }
    // The speed cost is paid once per touch, not per physics step: sliding along a trunk
    // or squeezing between two boulders must never grind the rider to a halt.
    const hs = this.touching ? hs0 : hs0 * PHYS.deflectKeep;
    this.touching = true;
    const lim = this.stateName === 'ride' ? PHYS.maxHeading : PHYS.wingMaxHeading;
    this.heading = clamp(Math.atan2(this.vel.x, -this.vel.z), -lim, lim);
    this.speed = hs;
    this.vel.x = Math.sin(this.heading) * hs;
    this.vel.z = -Math.cos(this.heading) * hs;
    this.events.bumped = true;
    return true;
  }

  /** m/s^2 of nitro push right now: full, fading out as the speed nears nitroMaxSpeed. */
  nitroPush(speed) {
    if (this.nitroTime <= 0) return 0;
    return PHYS.nitroAccel * clamp((PHYS.nitroMaxSpeed - speed) / 8, 0, 1);
  }

  /** A landing: charge the nitro by how high the air went (see PHYS.nitroJump). */
  chargeNitro() {
    const peak = this.airPeak;
    this.airPeak = 0;
    if (this.wingTime > 0 || this.nitro >= 1) return;
    const t = clamp((peak - PHYS.nitroJump[0]) / (PHYS.nitroJump[1] - PHYS.nitroJump[0]), 0, 1);
    const gain = PHYS.nitroPerJump * t * t * (3 - 2 * t);
    if (gain < 0.01) return;
    const before = this.nitro;
    this.nitro = Math.min(1, before + gain);
    this.events.nitroGain = this.nitro - before;
  }

  /** Height above the snow under the rider. */
  heightAbove() {
    return this.pos.y - this.hf.height(this.pos.x, this.pos.z);
  }

  /**
   * Rough time until the snow comes up to meet the rider: the gap over the closing speed
   * (falling speed relative to the ground sloping away underneath), with gravity.
   */
  timeToGround(above) {
    const grad = this.hf.gradient(this.pos.x, this.pos.z, this._grad);
    const closing = -(this.vel.y - (grad.x * this.vel.x + grad.z * this.vel.z));
    const g = PHYS.g;
    // above = closing*t + g/2 t^2 (lift ignored)
    return (-closing + Math.sqrt(Math.max(0, closing * closing + 2 * g * Math.max(0, above)))) / g;
  }

  get distance() {
    return Math.max(0, -this.pos.z - this.startD);
  }

  writeSnapshot() {
    const s = this.snapshot;
    const sp = this.vel.length();
    s.state = this.stateName;
    s.heading = this.heading;
    s.steer = this.steer;
    s.fwd = this.fwd;
    s.speed = sp;
    s.speedFrac = clamp(sp / PHYS.refTopSpeed, 0, 1.3);
    s.grounded = this.stateName === 'ride';
    s.wing = this.stateName === 'wingsuit' ? this.states.wingsuit.open : 0;
    s.prone = this.stateName === 'air' && this.states.air.prone;
    s.nitro = this.nitro;
    s.nitroBurn = this.nitroTime > 0 ? this.nitroTime / PHYS.nitroTime : 0;
    if (s.grounded) {
      s.above = 0;
      s.tImpact = 0;
    } else {
      s.above = this.heightAbove();
      s.tImpact = this.timeToGround(s.above);
    }
    s.airTime = this.airTime;
    s.stateTime = this.stateTime;
    s.distance = this.distance;
  }
}
