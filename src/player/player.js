// Player = physics body + state machine. States live in ./states and share this
// object's data. Adding wingsuit / parachute later means adding a state class and
// a transition into it (e.g. from AirState), nothing else.
import * as THREE from 'three';
import { PHYS } from '../config.js';
import { clamp } from '../core/math.js';
import { RideState } from './states/ride.js';
import { AirState } from './states/air.js';
import { CrashState } from './states/crash.js';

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
    this.crashDone = false;
    this.pendingAction = false;
    this.acc = 0;
    this._grad = { x: 0, z: 0 };

    this.events = { launched: false, landed: false, landImpact: 0, ollie: false, crashed: false };

    this.states = {
      ride: new RideState(this),
      air: new AirState(this),
      crash: new CrashState(this),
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
    this.pendingAction = false;
    this.crashDone = false;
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
    e.launched = e.landed = e.ollie = e.crashed = false;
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

  /** Called by states after moving. Switches to crash on contact. */
  checkObstacles() {
    if (this.obstacles && this.obstacles.collide(this.pos.x, this.pos.y, this.pos.z, PHYS.riderRadius)) {
      this.setState('crash', { reason: 'obstacle' });
      return true;
    }
    return false;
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
