// localStorage-backed app state: sources metadata, editor tabs, history, settings.
const KEY = 'quartz.v1.';

function load(name, fallback) {
  try {
    const raw = localStorage.getItem(KEY + name);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function save(name, value) {
  try { localStorage.setItem(KEY + name, JSON.stringify(value)); } catch { /* quota */ }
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
