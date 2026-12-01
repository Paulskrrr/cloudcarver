// Keyboard + touch/mouse. Exposes two axes in [-1, 1], steer and fwd, and three one-shots:
// action, wing and nitro. fwd: +1 = forward (tuck on the board, dive in the wingsuit),
// -1 = back (brake on the board, flare in the wingsuit).
//   Desktop: A/D or left/right steer, W/S or up/down = fwd, Space = ollie / start,
//            Q = wingsuit open / fold, E = nitro (once charged).
//   Touch:   drag anywhere, relative to where the finger went down (clamped):
//            sideways steers, up/down is fwd (past a dead zone, so carving doesn't brake);
//            a short tap = ollie / start; while one thumb steers, a second finger going
//            down anywhere = ollie at once; the wing button (right edge) = wingsuit,
//            the nitro button above it (shown once charged) = nitro.
import { clamp } from '../core/math.js';

const LEFT = new Set(['KeyA', 'ArrowLeft']);
const RIGHT = new Set(['KeyD', 'ArrowRight']);
const FWD = new Set(['KeyW', 'ArrowUp']);
const BACK = new Set(['KeyS', 'ArrowDown']);
const DEAD_Y = 0.25; // share of the drag range ignored vertically
const TAP_MS = 250;
const TAP_PX = 12;

export class Input {
  constructor(target = window) {
    this.target = target;
    this.left = false;
    this.right = false;
    this.fwdKey = false;
    this.backKey = false;
    this.action = false;
    this.wing = false;
    this.nitro = false;
    this.steer = 0;
    this.keySteer = 0;
    this.fwd = 0;
    this.keyFwd = 0;
    this.touchFwd = 0;
    this.anchorY = 0;
    this.pointerId = null;
    this.anchorX = 0;
    this.startX = 0;
    this.startY = 0;
    this.downAt = 0;
    this.moved = false;
    this.touchSteer = 0;

    this.onKeyDown = (e) => {
      // Let buttons and switches (settings) handle their own keys.
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLButtonElement) return;
      if (LEFT.has(e.code)) this.left = true;
      else if (RIGHT.has(e.code)) this.right = true;
      else if (FWD.has(e.code)) this.fwdKey = true;
      else if (BACK.has(e.code)) this.backKey = true;
      else if (e.code === 'Space') {
        if (!e.repeat) this.action = true;
      } else if (e.code === 'KeyQ') {
        if (!e.repeat) this.wing = true;
      } else if (e.code === 'KeyE') {
        if (!e.repeat) this.nitro = true;
      } else return;
      e.preventDefault();
    };
    this.onKeyUp = (e) => {
      if (LEFT.has(e.code)) this.left = false;
      else if (RIGHT.has(e.code)) this.right = false;
      else if (FWD.has(e.code)) this.fwdKey = false;
      else if (BACK.has(e.code)) this.backKey = false;
    };
    this.onBlur = () => {
      this.left = this.right = this.fwdKey = this.backKey = false;
      this.pointerId = null;
      this.touchSteer = this.touchFwd = 0;
    };
    this.onPointerDown = (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (this.pointerId !== null) {
        // A second finger: jump on touch-down (no wait for the release, timing matters
        // off a kicker) and leave the first finger steering.
        if (e.pointerId !== this.pointerId) {
          this.action = true;
          this.moved = true; // the first finger's own release must not add a second jump
        }
        return;
      }
      this.pointerId = e.pointerId;
      this.anchorX = this.startX = e.clientX;
      this.anchorY = this.startY = e.clientY;
      this.downAt = performance.now();
      this.moved = false;
      this.touchSteer = this.touchFwd = 0;
    };
    this.onPointerMove = (e) => {
      if (e.pointerId !== this.pointerId) return;
      const range = clamp(Math.min(innerWidth, innerHeight) * 0.2, 50, 160);
      let dx = e.clientX - this.anchorX;
      // Drag past the limit drags the anchor along, so reversing responds immediately.
      if (dx > range) { this.anchorX = e.clientX - range; dx = range; }
      else if (dx < -range) { this.anchorX = e.clientX + range; dx = -range; }
      this.touchSteer = dx / range;
      let dy = e.clientY - this.anchorY;
      if (dy > range) { this.anchorY = e.clientY - range; dy = range; }
      else if (dy < -range) { this.anchorY = e.clientY + range; dy = -range; }
      const fy = -dy / range; // drag up = forward
      this.touchFwd = Math.sign(fy) * clamp((Math.abs(fy) - DEAD_Y) / (1 - DEAD_Y), 0, 1);
      if (Math.abs(e.clientX - this.startX) > TAP_PX || Math.abs(e.clientY - this.startY) > TAP_PX) this.moved = true;
    };
    this.onPointerUp = (e) => {
      if (e.pointerId !== this.pointerId) return;
      if (!this.moved && performance.now() - this.downAt < TAP_MS) this.action = true;
      this.pointerId = null;
      this.touchSteer = this.touchFwd = 0;
    };
    this.prevent = (e) => e.preventDefault();

    window.addEventListener('keydown', this.onKeyDown);
    window.addEventListener('keyup', this.onKeyUp);
    window.addEventListener('blur', this.onBlur);
    target.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerUp);
    // No scroll, pinch-zoom, double-tap zoom or context menu.
    document.addEventListener('touchmove', this.prevent, { passive: false });
    document.addEventListener('gesturestart', this.prevent);
    document.addEventListener('dblclick', this.prevent);
    document.addEventListener('contextmenu', this.prevent);
  }

  update(dt) {
    const k = (this.right ? 1 : 0) - (this.left ? 1 : 0);
    // Keys ramp in (quick) and release faster, so taps make small corrections.
    const rate = k === 0 ? 10 : 8; // full steer in ~0.12 s (playtest: 0.2 s felt late)
    this.keySteer += clamp(k - this.keySteer, -rate * dt, rate * dt);
    this.steer = this.pointerId !== null ? this.touchSteer : this.keySteer;
    const f = (this.fwdKey ? 1 : 0) - (this.backKey ? 1 : 0);
    const fr = f === 0 ? 8 : 4;
    this.keyFwd += clamp(f - this.keyFwd, -fr * dt, fr * dt);
    this.fwd = this.pointerId !== null ? this.touchFwd : this.keyFwd;
  }

  consumeAction() {
    const a = this.action;
    this.action = false;
    return a;
  }

  consumeWing() {
    const w = this.wing;
    this.wing = false;
    return w;
  }

  consumeNitro() {
    const n = this.nitro;
    this.nitro = false;
    return n;
  }

  /** The on-screen nitro button calls this. */
  pressNitro() {
    this.nitro = true;
  }

  /** The on-screen wing button (touch) calls this. */
  pressWing() {
    this.wing = true;
  }

  dispose() {
    window.removeEventListener('keydown', this.onKeyDown);
    window.removeEventListener('keyup', this.onKeyUp);
    window.removeEventListener('blur', this.onBlur);
    this.target.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerUp);
    document.removeEventListener('touchmove', this.prevent);
    document.removeEventListener('gesturestart', this.prevent);
    document.removeEventListener('dblclick', this.prevent);
    document.removeEventListener('contextmenu', this.prevent);
  }
}
