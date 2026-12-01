// DOM overlay: distance / speed / best HUD and the start screen. Writes text only on change.
// Nitro: a thin bar across the top shows the charge for a moment whenever a jump adds
// to it (it flashes, goes cyan when full, and fades BAR_HOLD s after it has filled);
// the nitro button shows while it's full.
const BAR_FILL = 0.45; // s: the bar's fill animation (matches the CSS transition)
const BAR_HOLD = 1.0; // s it stays up after filling (a bit longer when full)

export class Hud {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.hud = $('hud');
    this.left = $('hud-left'); // distance + best
    this.dist = $('hud-dist');
    this.speed = $('hud-speed');
    this.bestEl = $('hud-best');
    this.fps = $('hud-fps');
    this.title = $('title');
    this.titleBest = $('title-best');
    this.wingBtn = $('wing-btn');
    this.nitroBtn = $('nitro-btn');
    this.nitroBar = $('nitro-bar');
    this.nitroFill = this.nitroBar.firstElementChild;
    this.barTimer = 0;
    this.lastNitroReady = null;
    this.lastDist = this.lastSpeed = this.lastBest = -1;
    this.lastWing = null;
    const touch = (this.touch = matchMedia('(pointer: coarse)').matches);
    for (const el of document.querySelectorAll('[data-hint]')) {
      el.textContent = touch ? el.dataset.touch : el.dataset.keys;
    }
  }

  showTitle(best) {
    this.titleBest.textContent = best > 0 ? `Best ${best} m` : '';
    this.title.classList.remove('hidden');
    this.hud.classList.add('hidden');
    this.wingBtn.classList.add('hidden');
    this.nitroBtn.classList.add('hidden');
    this.nitroBar.classList.remove('show', 'gain', 'full');
  }

  /** The touch wing button calls `onPress` on pointerdown (no wait for the click). */
  bindWing(onPress) {
    this.wingBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault(); // no focus, no synthetic click, no text selection
      e.stopPropagation();
      onPress();
    });
  }

  /** The nitro button calls `onPress` on pointerdown. */
  bindNitro(onPress) {
    this.nitroBtn.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      onPress();
    });
  }

  showPlaying() {
    this.title.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.wingBtn.classList.toggle('hidden', !this.touch);
    this.lastDist = this.lastSpeed = this.lastBest = -1;
    this.lastWing = null;
    this.lastNitroReady = null;
    this.barTimer = 0;
    this.nitroBar.classList.remove('show', 'gain', 'full');
    this.nitroFill.style.transform = 'scaleX(0)';
  }

  update(ps, best, dt = 0) {
    const d = Math.floor(ps.distance);
    if (d !== this.lastDist) {
      this.dist.textContent = `${d} m`;
      this.lastDist = d;
    }
    const s = Math.round(ps.speed * 3.6);
    if (s !== this.lastSpeed) {
      this.speed.textContent = `${s} km/h`;
      this.lastSpeed = s;
    }
    const wing = ps.state === 'wingsuit';
    if (wing !== this.lastWing) {
      this.wingBtn.classList.toggle('on', wing);
      this.wingBtn.setAttribute('aria-label', wing ? 'Back to board' : 'Wingsuit'); // CSS swaps the icon
      this.lastWing = wing;
    }
    // Nitro charge bar: up when a jump adds to it, gone BAR_HOLD s after it has filled.
    const ev = ps.events;
    if (ev.nitroGain > 0) {
      this.nitroFill.style.transform = `scaleX(${ps.nitro.toFixed(3)})`; // animates from the last value
      const bar = this.nitroBar;
      const full = ps.nitro >= 1;
      bar.classList.add('show');
      bar.classList.remove('gain', 'full'); // restart the flash / full animations
      void bar.offsetWidth;
      bar.classList.add('gain');
      if (full) bar.classList.add('full');
      this.barTimer = BAR_FILL + BAR_HOLD + (full ? 0.4 : 0);
    } else if (this.barTimer > 0) {
      this.barTimer -= dt;
      if (this.barTimer <= 0) this.nitroBar.classList.remove('show', 'gain', 'full');
    }
    if (ev.nitroStart) this.nitroFill.style.transform = 'scaleX(0)'; // hidden: resets unseen
    const ready = ps.nitro >= 1 && ps.nitroBurn === 0;
    if (ready !== this.lastNitroReady) {
      this.nitroBtn.classList.toggle('hidden', !ready);
      this.lastNitroReady = ready;
    }
    if (best !== this.lastBest) {
      this.bestEl.textContent = best > 0 ? `best ${best} m` : '';
      this.lastBest = best;
    }
  }

  /** Show or hide the distance group and the speed readout (from Settings). */
  applySettings({ showDistance, showSpeed }) {
    this.left.classList.toggle('invisible', !showDistance);
    this.speed.classList.toggle('invisible', !showSpeed);
  }

  setFps(text) {
    this.fps.textContent = text;
  }
}
