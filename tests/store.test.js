import { describe, it, expect, beforeEach, vi } from 'vitest';
import { getSources, setSources, getTabs, setTabs, getHistory, setHistory, getSettings, setSettings } from '../src/store.js';

beforeEach(() => localStorage.clear());

describe('store', () => {
  it('returns defaults when nothing is stored', () => {
    expect(getSources()).toEqual([]);
    expect(getTabs()).toBeNull();
    expect(getHistory()).toEqual([]);
    expect(getSettings()).toEqual({ accent: 'blurple', glow: true, sampleLoaded: false });
  });

  it('round-trips values', () => {
    const sources = [{ id: '1', type: 'file', table: 't' }];
    setSources(sources);
    expect(getSources()).toEqual(sources);

    const tabs = { list: [{ id: 'a', name: 'x.sql', content: 'SELECT 1', saved: '' }], activeId: 'a' };
    setTabs(tabs);
    expect(getTabs()).toEqual(tabs);

    setSettings({ accent: 'teal', glow: false, sampleLoaded: true });
    expect(getSettings().accent).toBe('teal');
  });

  it('falls back on corrupted JSON', () => {
    localStorage.setItem('mallard.v1.sources', '{nope');
    expect(getSources()).toEqual([]);
  });

  it('migrates legacy quartz.v1.* keys on load without clobbering new ones', async () => {
    localStorage.setItem('quartz.v1.history', '[{"sql":"old"}]');
    localStorage.setItem('quartz.v1.settings', '{"accent":"rose"}');
    localStorage.setItem('mallard.v1.settings', '{"accent":"teal"}');
    vi.resetModules();
    const fresh = await import('../src/store.js');
    expect(fresh.getHistory()).toEqual([{ sql: 'old' }]);
    expect(fresh.getSettings().accent).toBe('teal');
    expect(localStorage.getItem('quartz.v1.history')).toBeNull();
    expect(localStorage.getItem('quartz.v1.settings')).toBeNull();
  });

  it('caps history at 200 entries', () => {
    const entries = Array.from({ length: 250 }, (_, i) => ({ sql: `q${i}`, ts: i }));
    setHistory(entries);
    const stored = getHistory();
    expect(stored).toHaveLength(200);
    expect(stored[0].sql).toBe('q0');
  });

  it('reports failure instead of throwing when the write is rejected (quota)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const setItem = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    expect(setSettings({ accent: 'teal', glow: true, sampleLoaded: false })).toBe(false);
    expect(warn).toHaveBeenCalled();
    setItem.mockRestore();
    warn.mockRestore();
  });
});
