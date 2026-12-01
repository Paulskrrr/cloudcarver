// DOM overlay: distance / speed HUD, start screen, crash screen. Writes text only on change.
export class Hud {
  constructor() {
    const $ = (id) => document.getElementById(id);
    this.hud = $('hud');
    this.dist = $('hud-dist');
    this.speed = $('hud-speed');
    this.fps = $('hud-fps');
    this.title = $('title');
    this.crash = $('crash');
    this.crashDist = $('crash-dist');
    this.crashBest = $('crash-best');
    this.crashNew = $('crash-new');
    this.titleBest = $('title-best');
    this.lastDist = -1;
    this.lastSpeed = -1;
    const touch = matchMedia('(pointer: coarse)').matches;
    for (const el of document.querySelectorAll('[data-hint]')) {
      el.textContent = touch ? el.dataset.touch : el.dataset.keys;
    }
  }

  showTitle(best) {
    this.titleBest.textContent = best > 0 ? `Best ${best} m` : '';
    this.title.classList.remove('hidden');
    this.crash.classList.add('hidden');
    this.hud.classList.add('hidden');
  }

  showPlaying() {
    this.title.classList.add('hidden');
    this.crash.classList.add('hidden');
    this.hud.classList.remove('hidden');
    this.lastDist = this.lastSpeed = -1;
  }

  showCrash(dist, best, isNew) {
    this.crashDist.textContent = `${dist} m`;
    this.crashBest.textContent = `Best ${best} m`;
    this.crashNew.classList.toggle('hidden', !isNew);
    this.crash.classList.remove('hidden');
  }

  update(ps) {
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
  }

  setFps(text) {
    this.fps.textContent = text;
  }
}
