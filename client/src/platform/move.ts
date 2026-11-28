/**
 * The game moved from wasteland.lol to deadland.lol. The old domain sends players here with
 * their saved keys (`wasteland.*`: session, settings, last choices) in `#move=<JSON>`
 * (deploy/moved/move.js). They are taken once, and only when this browser has no session here
 * yet, so an existing account on the new domain is never replaced.
 */
const PREFIX = '#move=';
const KEY_PREFIX = 'wasteland.';
const SESSION_KEY = 'wasteland.auth.v1';

/** Writes the carried keys into `storage`; returns how many were taken. */
export function importMovedStorage(hash: string, storage: Pick<Storage, 'getItem' | 'setItem'>): number {
  if (!hash.startsWith(PREFIX)) return 0;
  let data: unknown;
  try {
    data = JSON.parse(decodeURIComponent(hash.slice(PREFIX.length)));
  } catch {
    return 0;
  }
  if (!data || typeof data !== 'object' || storage.getItem(SESSION_KEY) !== null) return 0;
  let taken = 0;
  for (const [key, value] of Object.entries(data)) {
    if (!key.startsWith(KEY_PREFIX) || typeof value !== 'string' || storage.getItem(key) !== null) continue;
    storage.setItem(key, value);
    taken += 1;
  }
  return taken;
}

/** In the browser: takes the carried keys and drops the fragment from the address bar. */
export function takeMovedStorage(): void {
  if (!window.location.hash.startsWith(PREFIX)) return;
  try {
    importMovedStorage(window.location.hash, window.localStorage);
  } catch { /* Storage blocked: the player starts signed out, the old domain keeps the data. */ }
  window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
