// CRASH: the rider tumbles and slides to a stop. After crashDuration the game
// shows the crash screen (Player.crashDone).
import { PHYS } from '../../config.js';

export class CrashState {
  constructor(player) {
    this.p = player;
  }

  enter(arg) {
    const p = this.p;
    p.events.crashed = true;
    p.crashDone = false;
    this.reason = arg ? arg.reason : 'unknown';
    if (this.reason === 'obstacle') {
      // Bounce back off the tree/rock
      p.vel.x *= -0.15;
      p.vel.z *= -0.15;
      p.vel.y = 2.5;
    } else {
      p.vel.multiplyScalar(0.55);
    }
  }

  step(dt) {
    const p = this.p;
    const hf = p.hf;
    const hs = Math.hypot(p.vel.x, p.vel.z);
    if (hs > 0) {
      const ns = Math.max(0, hs - PHYS.crashFriction * dt);
      p.vel.x *= ns / hs;
      p.vel.z *= ns / hs;
    }
    p.vel.y -= PHYS.g * dt;
    p.pos.addScaledVector(p.vel, dt);
    const h = hf.height(p.pos.x, p.pos.z);
    if (p.pos.y < h) {
      p.pos.y = h;
      p.vel.y = Math.max(0, p.vel.y);
      hf.normal(p.pos.x, p.pos.z, p.normal);
    }
    if (p.stateTime > PHYS.crashDuration) p.crashDone = true;
  }
}
