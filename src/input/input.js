// Keyboard + touch/mouse. Exposes a steer value in [-1, 1] and a one-shot action.
//   Desktop: A/D or arrows steer, Space = ollie / start / restart.
//   Touch:   drag horizontally anywhere (relative to where the finger went down, clamped);
//            a short tap = ollie / start / restart.
import { clamp } from '../core/math.js';

const LEFT = new Set(['KeyA', 'ArrowLeft']);
const RIGHT = new Set(['KeyD', 'ArrowRight']);
const TAP_MS = 250;
const TAP_PX = 12;

export class Input {
  constructor(target = window) {
    this.target = target;
    this.left = false;
    this.right = false;
    this.action = false;
    this.steer = 0;
    this.keySteer = 0;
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
      else if (e.code === 'Space') {
        if (!e.repeat) this.action = true;
      } else return;
      e.preventDefault();
    };
    this.onKeyUp = (e) => {
      if (LEFT.has(e.code)) this.left = false;
      else if (RIGHT.has(e.code)) this.right = false;
    };
    this.onBlur = () => {
      this.left = this.right = false;
      this.pointerId = null;
      this.touchSteer = 0;
    };
    this.onPointerDown = (e) => {
      if (this.pointerId !== null || (e.pointerType === 'mouse' && e.button !== 0)) return;
      this.pointerId = e.pointerId;
      this.anchorX = this.startX = e.clientX;
      this.startY = e.clientY;
      this.downAt = performance.now();
      this.moved = false;
      this.touchSteer = 0;
    };
    this.onPointerMove = (e) => {
      if (e.pointerId !== this.pointerId) return;
      const range = clamp(Math.min(innerWidth, innerHeight) * 0.2, 50, 160);
      let dx = e.clientX - this.anchorX;
      // Drag past the limit drags the anchor along, so reversing responds immediately.
      if (dx > range) { this.anchorX = e.clientX - range; dx = range; }
      else if (dx < -range) { this.anchorX = e.clientX + range; dx = -range; }
      this.touchSteer = dx / range;
      if (Math.abs(e.clientX - this.startX) > TAP_PX || Math.abs(e.clientY - this.startY) > TAP_PX) this.moved = true;
    };
    this.onPointerUp = (e) => {
      if (e.pointerId !== this.pointerId) return;
      if (!this.moved && performance.now() - this.downAt < TAP_MS) this.action = true;
      this.pointerId = null;
      this.touchSteer = 0;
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
    const rate = k === 0 ? 9 : 5;
    this.keySteer += clamp(k - this.keySteer, -rate * dt, rate * dt);
    this.steer = this.pointerId !== null ? this.touchSteer : this.keySteer;
  }

  consumeAction() {
    const a = this.action;
    this.action = false;
    return a;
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
