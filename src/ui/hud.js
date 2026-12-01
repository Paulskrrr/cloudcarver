// DOM overlay: distance / speed / best HUD and the start screen. Writes text only on change.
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
    this.lastDist = this.lastSpeed = this.lastBest = -1;
    const touch = matchMedia('(pointer: coarse)').matches;
    for (const el of document.querySelectorAll('[data-hint]')) {
      el.textContent = touch ? el.dataset.touch : el.dataset.keys;
    }
  }

  showTitle(best) {
    this.titleBest.textContent = best > 0 ? `Best ${best} m` : '';
    this.title.classList.remove('hidden');
    this.hud.classList.add('hidden');
  }

  showPlaying() {
    this.title.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.lastDist = this.lastSpeed = this.lastBest = -1;
  }

  update(ps, best) {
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
