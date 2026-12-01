// localStorage can throw (private mode, blocked storage): never let that break the game.
const KEY = 'cloudcarver.best';
const LEGACY_KEY = 'downhill.best'; // the game's name before the rename

export function loadBest() {
  try {
    let v = localStorage.getItem(KEY);
    if (v === null) {
      // One-time migration from the old name, so nobody loses their best.
      v = localStorage.getItem(LEGACY_KEY);
      if (v !== null) {
        localStorage.setItem(KEY, v);
        localStorage.removeItem(LEGACY_KEY);
      }
    }
    return Number(v) || 0;
  } catch {
    return 0;
  }
}

export function saveBest(metres) {
  try {
    localStorage.setItem(KEY, String(Math.floor(metres)));
  } catch {
    /* ignore */
  }
}

// Player settings. Unknown or missing keys fall back to the defaults, so adding a
// setting later never breaks an older save.
const SETTINGS_KEY = 'cloudcarver.settings';
export const DEFAULT_SETTINGS = Object.freeze({ showDistance: false, showSpeed: false, sound: true, music: true });

export function loadSettings() {
  const s = { ...DEFAULT_SETTINGS };
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
    for (const k of Object.keys(s)) if (typeof saved[k] === typeof s[k]) s[k] = saved[k];
  } catch {
    /* ignore: defaults */
  }
  return s;
}

export function saveSettings(settings) {
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
  } catch {
    /* ignore */
  }
}
