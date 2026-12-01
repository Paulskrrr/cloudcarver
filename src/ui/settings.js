// Settings panel. Only reachable from the title screen (between rides): the gear button
// lives inside #title, so it disappears with it once the ride starts.
// While the panel is open the game ignores Space / taps, so changing a toggle never
// starts a ride by accident.
import { loadSettings, saveSettings } from './storage.js';

export class Settings {
  /** @param {(s: object) => void} onChange called with the settings now and on every change */
  constructor(onChange) {
    const $ = (id) => document.getElementById(id);
    this.onChange = onChange;
    this.values = loadSettings();
    this.open = false;
    this.title = $('title');
    this.panel = $('settings');
    this.button = $('settings-btn');
    this.done = $('settings-done');
    this.toggles = [...this.panel.querySelectorAll('input[data-setting]')];

    for (const t of this.toggles) {
      t.checked = !!this.values[t.dataset.setting];
      t.addEventListener('change', () => {
        this.values[t.dataset.setting] = t.checked;
        saveSettings(this.values);
        this.onChange(this.values);
        // After a click or tap, don't leave focus on the switch: a later Space would flip
        // it back. Keyboard users (focus-visible) keep their place.
        if (!t.matches(':focus-visible')) this.done.focus({ preventScroll: true });
      });
    }
    this.button.addEventListener('click', () => this.show());
    this.done.addEventListener('click', () => this.hide());
    // A tap on the dimmed backdrop (outside the card) closes it too.
    this.panel.addEventListener('click', (e) => {
      if (e.target === this.panel) this.hide();
    });
    this.onKey = (e) => {
      if (this.open && e.code === 'Escape') this.hide();
    };
    window.addEventListener('keydown', this.onKey);
    onChange(this.values);
  }

  show() {
    this.open = true;
    this.title.classList.add('hidden');
    this.panel.classList.remove('hidden');
    // Focus "Done": Space / Enter (the ride keys) close the panel instead of flipping a switch.
    this.done.focus({ preventScroll: true });
  }

  hide() {
    this.open = false;
    this.panel.classList.add('hidden');
    this.title.classList.remove('hidden');
    // Give focus back to the canvas, so the next Space starts the ride instead of
    // re-pressing whichever control was focused.
    document.activeElement?.blur();
    document.getElementById('game').focus({ preventScroll: true });
  }

  dispose() {
    window.removeEventListener('keydown', this.onKey);
  }
}
