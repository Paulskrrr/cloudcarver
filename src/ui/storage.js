// localStorage can throw (private mode, blocked storage): never let that break the game.
const KEY = 'downhill.best';

export function loadBest() {
  try {
    return Number(localStorage.getItem(KEY)) || 0;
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
