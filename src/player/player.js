// Player = physics body + state machine. States live in ./states and share this
// object's data. Adding wingsuit / parachute later means adding a state class and
// a transition into it (e.g. from AirState), nothing else.
//
// Cloudcarver is a calm runner: there is no fail state. Landings always succeed and
// props deflect the rider instead of stopping the run.
import * as THREE from 'three';
import { PHYS } from '../config.js';
import { clamp } from '../core/math.js';
import { RideState } from './states/ride.js';
import { AirState } from './states/air.js';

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
    this.airTime = 0;
    this.stateTime = 0;
    this.startD = 0;
    this.pendingAction = false;
    this.acc = 0;
    this._grad = { x: 0, z: 0 };
    this._push = { x: 0, z: 0 };
    this.touching = false;
    this.touchTime = 0;
    this.freeTime = 0;
    this.ghost = 0;

    this.events = { launched: false, landed: false, landImpact: 0, ollie: false, bumped: false };

    this.states = {
      ride: new RideState(this),
      air: new AirState(this),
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
      speed: 0,
      speedFrac: 0,
      grounded: true,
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
    e.launched = e.landed = e.ollie = e.bumped = false;
    e.landImpact = 0;
  }

  /** Advance with fixed physics steps. controls = { steer: -1..1, action: bool } */
  update(dt, controls) {
    this.clearEvents();
    if (controls.action) this.pendingAction = true;
    this.acc += dt;
    let n = 0;
    while (this.acc >= PHYS.dt && n < PHYS.maxSubsteps) {
      const action = this.pendingAction;
      this.pendingAction = false;
      this.steer = controls.steer;
      this.state.step(PHYS.dt, controls.steer, action);
      this.stateTime += PHYS.dt;
      this.acc -= PHYS.dt;
      n++;
    }
    if (n === PHYS.maxSubsteps) this.acc = 0; // fell too far behind: drop time instead of spiralling
    this.writeSnapshot();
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
    this.heading = clamp(Math.atan2(this.vel.x, -this.vel.z), -PHYS.maxHeading, PHYS.maxHeading);
    this.speed = hs;
    this.vel.x = Math.sin(this.heading) * hs;
    this.vel.z = -Math.cos(this.heading) * hs;
    this.events.bumped = true;
    return true;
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
    s.speed = sp;
    s.speedFrac = clamp(sp / PHYS.refTopSpeed, 0, 1.3);
    s.grounded = this.stateName === 'ride';
    s.airTime = this.airTime;
    s.stateTime = this.stateTime;
    s.distance = this.distance;
  }
}
