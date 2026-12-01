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
