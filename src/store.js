// localStorage-backed app state: sources metadata, editor tabs, history, settings.
const KEY = 'mallard.v1.';
const OLD_KEY = 'quartz.v1.';

// One-time migration from the pre-rename key prefix.
try {
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith(OLD_KEY)) {
      const target = KEY + k.slice(OLD_KEY.length);
      if (localStorage.getItem(target) === null) {
        localStorage.setItem(target, localStorage.getItem(k));
      }
      localStorage.removeItem(k);
    }
  }
} catch { /* storage unavailable */ }

function load(name, fallback) {
  try {
    const raw = localStorage.getItem(KEY + name);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

// Returns false if the write failed (e.g. quota exceeded) so callers can react
// rather than losing data silently.
function save(name, value) {
  try {
    localStorage.setItem(KEY + name, JSON.stringify(value));
    return true;
  } catch (e) {
    console.warn(`Could not persist ${name} — storage may be full.`, e);
    return false;
  }
}

// sources: [{id, type: 'file'|'url'|'attach', fileName?, url?, kind, table}]
export const getSources = () => load('sources', []);
export const setSources = (s) => save('sources', s);

// tabs: {list: [{id, name, content, saved}], activeId}
export const getTabs = () => load('tabs', null);
export const setTabs = (t) => save('tabs', t);

// history: [{sql, ts, ms, rows, ok, error?}] newest first
export const getHistory = () => load('history', []);
export const setHistory = (h) => save('history', h.slice(0, 200));

export const getSettings = () => load('settings', { accent: 'blurple', glow: true, sampleLoaded: false });
export const setSettings = (s) => save('settings', s);
