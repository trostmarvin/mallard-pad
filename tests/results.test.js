import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { showResults, showError, clearResults } from '../src/results.js';

function res(overrides = {}) {
  return {
    label: 'Result 1',
    columns: ['name', 'amount'],
    numeric: [false, true],
    rows: [['Aurora', 12.5], ['Kestrel', null]],
    rowCount: 2,
    elapsedMs: 34,
    ...overrides,
  };
}

beforeEach(() => {
  document.body.innerHTML = '<div id="results"></div><div id="toast-root"></div>';
});

describe('results rendering', () => {
  it('renders the empty state with the keyboard hint', () => {
    clearResults();
    expect(document.querySelector('.results-empty-title').textContent).toBe('Results will appear here');
    expect(document.querySelector('.kbd-inline')).toBeTruthy();
  });

  it('renders a status-only run (no result sets)', () => {
    showResults([], { status: '2 statements OK · 5 rows affected' });
    expect(document.querySelector('.results-empty-title').textContent).toBe('Statements executed');
    expect(document.body.textContent).toContain('2 statements OK');
  });

  it('renders an error panel', () => {
    showError('Catalog Error: nope');
    expect(document.querySelector('.result-error').textContent).toBe('Catalog Error: nope');
  });

  it('renders a table with headers, numeric alignment and NULL styling', () => {
    showResults([res()]);
    const ths = [...document.querySelectorAll('th')].map((t) => t.textContent);
    expect(ths).toEqual(['name', 'amount']);
    expect(document.querySelector('.results-stat').textContent).toBe('2 rows');
    expect(document.body.textContent).toContain('34 ms');
    const nullCell = document.querySelector('.cell-null');
    expect(nullCell.textContent).toBe('NULL');
    expect(document.querySelector('.cell-num').textContent).toBe('12.5');
  });

  it('formats sub-second and second timings and singular row', () => {
    showResults([res({ rows: [['a', 1]], rowCount: 1, elapsedMs: 2500 })]);
    expect(document.querySelector('.results-stat').textContent).toBe('1 row');
    expect(document.body.textContent).toContain('2.50 s');
  });

  it('switches between result tabs and shows badges on inactive tabs', () => {
    showResults([res(), res({ label: 'Result 2', rows: [['x', 1]], rowCount: 1 })]);
    const tabs = document.querySelectorAll('.rtab');
    expect(tabs).toHaveLength(2);
    expect(tabs[1].querySelector('.rtab-badge').textContent).toBe('1');
    tabs[1].click();
    expect(document.querySelector('.rtab.active').textContent).toContain('Result 2');
    expect(document.querySelector('.results-stat').textContent).toBe('1 row');
  });

  it('caps rendering at 2000 rows and notes the truncation', () => {
    const rows = Array.from({ length: 2400 }, (_, i) => [String(i), i]);
    showResults([res({ rows, rowCount: 2400 })]);
    expect(document.querySelectorAll('tbody tr')).toHaveLength(2000);
    expect(document.querySelector('.result-note').textContent).toContain('first 2,000 of 2,400');
  });

  it('formats large floats without locale grouping breakage', () => {
    showResults([res({ rows: [['big', 1234567.891]], rowCount: 1 })]);
    expect(document.querySelector('.cell-num').textContent).toBe('1,234,567.891');
  });
});

describe('CSV export', () => {
  const realCreate = globalThis.URL.createObjectURL;
  const realRevoke = globalThis.URL.revokeObjectURL;
  afterEach(() => {
    globalThis.URL.createObjectURL = realCreate;
    globalThis.URL.revokeObjectURL = realRevoke;
  });

  it('escapes quotes, commas and newlines; nulls become empty', async () => {
    let blob;
    globalThis.URL.createObjectURL = vi.fn((b) => { blob = b; return 'blob:x'; });
    globalThis.URL.revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

    showResults([res({
      columns: ['a', 'b'],
      numeric: [false, false],
      rows: [['plain', 'has,comma'], ['has"quote', null], ['multi\nline', 'x']],
      rowCount: 3,
    })]);
    document.querySelector('.results-meta .btn-ghost').click();

    expect(clickSpy).toHaveBeenCalled();
    // Excel-friendly: raw bytes lead with the UTF-8 BOM (EF BB BF). blob.text()
    // decodes via TextDecoder which strips the BOM, so check the bytes directly.
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect([bytes[0], bytes[1], bytes[2]]).toEqual([0xEF, 0xBB, 0xBF]);
    const body = await blob.text(); // BOM already stripped by TextDecoder
    expect(body.split('\r\n')[0]).toBe('a,b'); // CRLF row terminators
    expect(body).toContain('plain,"has,comma"');
    expect(body).toContain('"has""quote",');
    expect(body).toContain('"multi\nline",x'); // embedded newline in data stays as-is inside quotes
    expect(document.querySelector('.toast.ok').textContent).toContain('Exported 3 rows');
    clickSpy.mockRestore();
  });

  it('revokes the blob URL after the click so the browser can start the download', () => {
    vi.useFakeTimers();
    try {
      globalThis.URL.createObjectURL = vi.fn(() => 'blob:export');
      const revoke = globalThis.URL.revokeObjectURL = vi.fn();
      const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

      showResults([res()]);
      document.querySelector('.results-meta .btn-ghost').click();

      // URL must still be valid at click time so the browser can start the download.
      expect(revoke).not.toHaveBeenCalled();
      vi.advanceTimersByTime(0);
      expect(revoke).toHaveBeenCalledWith('blob:export');
      clickSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });
});
