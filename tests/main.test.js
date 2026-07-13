import { describe, it, expect, vi, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const dbMock = vi.hoisted(() => ({
  initDB: vi.fn(async () => {}),
  runStatement: vi.fn(async () => ({ columns: [], columnTypes: [], numeric: [], rows: [], rowCount: 0, elapsedMs: 1 })),
  getCatalog: vi.fn(async () => []),
  duckdbVersion: vi.fn(async () => 'v1.2.3'),
  importBuffer: vi.fn(async () => {}),
  importURL: vi.fn(async () => {}),
  dropTable: vi.fn(async () => {}),
  dropView: vi.fn(async () => {}),
  dropFile: vi.fn(async () => {}),
  attachRemoteDuckDB: vi.fn(async () => {}),
  detachDatabase: vi.fn(async () => {}),
}));
const editorState = vi.hoisted(() => ({ doc: '', sel: '', onChange: null, onRun: null }));
const editorMock = vi.hoisted(() => ({
  createEditor: vi.fn((parent, opts) => {
    editorState.doc = opts.doc;
    editorState.onChange = opts.onChange;
    editorState.onRun = opts.onRun;
    return { isFake: true };
  }),
  updateEditorSchema: vi.fn(),
  getEditorText: vi.fn(() => editorState.doc),
  getSelectionText: vi.fn(() => editorState.sel),
  setEditorText: vi.fn((view, text) => { editorState.doc = text; }),
  insertAtCursor: vi.fn(),
}));
const opfsMock = vi.hoisted(() => ({
  opfsAvailable: vi.fn(() => true),
  saveSourceFile: vi.fn(async () => {}),
  readSourceFile: vi.fn(async () => new ArrayBuffer(2)),
  deleteSourceFile: vi.fn(async () => {}),
}));

vi.mock('../src/db.js', () => dbMock);
vi.mock('../src/editor.js', () => editorMock);
vi.mock('../src/opfs.js', () => opfsMock);

function selectResult(cols, rows) {
  return {
    columns: cols,
    columnTypes: cols.map(() => 'utf8'),
    numeric: cols.map(() => false),
    rows,
    rowCount: rows.length,
    elapsedMs: 5,
  };
}

function flush() {
  return new Promise((r) => setTimeout(r, 0));
}

beforeAll(async () => {
  const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
  document.body.innerHTML = html.match(/<body>([\s\S]*)<script type="module"/)[1];
  localStorage.clear();
  await import('../src/main.js');
  await vi.waitFor(() => {
    if (document.getElementById('run-btn').disabled) throw new Error('not booted');
  });
});

describe('boot', () => {
  it('shows the local engine connection and enables the toolbar', () => {
    expect(document.getElementById('conn-name').textContent).toBe('local');
    expect(document.getElementById('conn-kind').textContent).toBe('duckdb 1.2.3');
    for (const id of ['run-btn', 'save-btn', 'format-btn', 'history-btn']) {
      expect(document.getElementById(id).disabled).toBe(false);
    }
  });

  it('starts with a single untitled tab and the empty sidebar', () => {
    expect(document.querySelector('.tab.active').textContent).toContain('untitled.sql');
    expect(document.querySelector('.sidebar-empty')).toBeTruthy();
  });

  it('uses Ctrl labels on non-mac platforms', () => {
    expect(document.getElementById('run-kbd').textContent).toBe('Ctrl↵');
    expect(document.getElementById('save-btn').dataset.tip).toContain('Ctrl+');
  });
});

describe('running queries', () => {
  it('renders one result tab per result set and records history', async () => {
    editorState.doc = 'SELECT 1; SELECT 2';
    dbMock.runStatement
      .mockResolvedValueOnce(selectResult(['a'], [['x']]))
      .mockResolvedValueOnce(selectResult(['b'], [['y'], ['z']]));
    document.getElementById('run-btn').click();
    await vi.waitFor(() => {
      if (!document.querySelector('.rtab')) throw new Error('no results yet');
    });
    const tabs = [...document.querySelectorAll('.rtab')].map((t) => t.textContent);
    expect(tabs[0]).toContain('Result 1');
    expect(tabs[1]).toContain('Result 2');
    const history = JSON.parse(localStorage.getItem('mallard.v1.history'));
    expect(history[0]).toMatchObject({ sql: 'SELECT 1; SELECT 2', ok: true, rows: 3 });
    expect(dbMock.getCatalog).toHaveBeenCalled();
  });

  it('runs only the selection when one exists', async () => {
    editorState.doc = 'SELECT 1; SELECT 2';
    editorState.sel = 'SELECT 2';
    dbMock.runStatement.mockClear();
    dbMock.runStatement.mockResolvedValueOnce(selectResult(['b'], [['y']]));
    editorState.onRun();
    await flush();
    expect(dbMock.runStatement).toHaveBeenCalledTimes(1);
    expect(dbMock.runStatement).toHaveBeenCalledWith('SELECT 2');
    editorState.sel = '';
  });

  it('summarizes DDL/DML-only runs as a status line', async () => {
    editorState.doc = "CREATE TABLE t(a int); INSERT INTO t VALUES (1)";
    dbMock.runStatement
      .mockResolvedValueOnce(selectResult([], []))
      .mockResolvedValueOnce({ ...selectResult(['Count'], [[5]]), numeric: [true] });
    document.getElementById('run-btn').click();
    await vi.waitFor(() => {
      if (!document.body.textContent.includes('2 statements OK')) throw new Error('no status');
    });
    expect(document.body.textContent).toContain('5 rows affected');
  });

  it('shows errors in the results panel and records a failed history entry', async () => {
    editorState.doc = 'SELECT nope';
    dbMock.runStatement.mockRejectedValueOnce(new Error('Catalog Error: nope'));
    document.getElementById('run-btn').click();
    await vi.waitFor(() => {
      if (!document.querySelector('.result-error')) throw new Error('no error yet');
    });
    expect(document.querySelector('.result-error').textContent).toContain('Catalog Error');
    const history = JSON.parse(localStorage.getItem('mallard.v1.history'));
    expect(history[0].ok).toBe(false);
  });

  it('keeps earlier result sets on screen and surfaces the error when a later statement fails', async () => {
    editorState.doc = 'SELECT 1; SELECT bad';
    dbMock.runStatement.mockClear();
    dbMock.runStatement
      .mockResolvedValueOnce(selectResult(['a'], [['x']]))
      .mockRejectedValueOnce(new Error('Catalog Error: bad'));
    document.getElementById('run-btn').click();
    await vi.waitFor(() => {
      if (!document.querySelector('.rtab')) throw new Error('no results yet');
    });
    // the earlier result set is still rendered
    expect(document.querySelector('.rtab').textContent).toContain('Result 1');
    // the error is surfaced (status line + toast)
    await vi.waitFor(() => {
      const errToast = document.querySelector('.toast.err');
      if (!errToast) throw new Error('no error toast');
      expect(errToast.textContent).toContain('Statement 2 of 2 failed');
      expect(errToast.textContent).toContain('Catalog Error: bad');
    });
    // a failed run still logs ok:false
    const history = JSON.parse(localStorage.getItem('mallard.v1.history'));
    expect(history[0]).toMatchObject({ sql: 'SELECT 1; SELECT bad', ok: false });
  });

  it('still refreshes the schema when a statement fails mid-script', async () => {
    editorState.doc = 'CREATE TABLE a(x int); SELECT bad';
    dbMock.runStatement.mockClear();
    dbMock.getCatalog.mockClear();
    dbMock.runStatement
      .mockResolvedValueOnce(selectResult([], []))
      .mockRejectedValueOnce(new Error('Catalog Error: bad'));
    document.getElementById('run-btn').click();
    // refreshSchema (observable via getCatalog) runs even though the run failed
    await vi.waitFor(() => {
      if (!dbMock.getCatalog.mock.calls.length) throw new Error('schema not refreshed');
    });
    const history = JSON.parse(localStorage.getItem('mallard.v1.history'));
    expect(history[0].ok).toBe(false);
  });

  it('treats a real SELECT ... AS "Count" as rows-affected (isBareCount trap)', async () => {
    // Pins CURRENT behavior: a single-column result set literally named `Count`
    // is classified as a rows-affected tally, not rendered as a table. This is
    // the DML row-count shape DuckDB returns; a genuine `SELECT count(*) AS
    // "Count"` collides with it. See isBareCount() comment in main.js.
    editorState.doc = 'SELECT count(*) AS "Count" FROM t';
    dbMock.runStatement.mockClear();
    dbMock.runStatement.mockResolvedValueOnce({ ...selectResult(['Count'], [[7]]), numeric: [true] });
    document.getElementById('run-btn').click();
    await vi.waitFor(() => {
      if (!document.body.textContent.includes('1 statement OK')) throw new Error('no status');
    });
    // no result table was rendered — it was counted as 7 rows affected
    expect(document.querySelector('.rtab')).toBeNull();
    expect(document.body.textContent).toContain('7 rows affected');
  });

  it('ignores empty scripts', async () => {
    editorState.doc = '   ';
    dbMock.runStatement.mockClear();
    editorState.onRun();
    await flush();
    expect(dbMock.runStatement).not.toHaveBeenCalled();
  });

  it('runs via the keyboard shortcut', async () => {
    editorState.doc = 'SELECT 9';
    dbMock.runStatement.mockClear();
    dbMock.runStatement.mockResolvedValueOnce(selectResult(['n'], [['9']]));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }));
    await flush();
    expect(dbMock.runStatement).toHaveBeenCalledWith('SELECT 9');
  });
});

describe('tabs', () => {
  it('marks the tab dirty on change and clean after save', async () => {
    editorState.doc = 'SELECT 42';
    editorState.onChange();
    await vi.waitFor(() => {
      if (!document.querySelector('.tab.active .tab-dirty')) throw new Error('not dirty');
    });
    document.getElementById('save-btn').click();
    expect(document.querySelector('.tab.active .tab-dirty')).toBeNull();
    expect(document.querySelector('.toast.ok').textContent).toContain('Saved');
    const tabs = JSON.parse(localStorage.getItem('mallard.v1.tabs'));
    expect(tabs.list[0].saved).toBe('SELECT 42');
  });

  it('adds, switches and closes tabs', () => {
    document.querySelector('.tab-new').click();
    let tabs = document.querySelectorAll('.tab');
    expect(tabs).toHaveLength(2);
    expect(document.querySelector('.tab.active').textContent).toContain('untitled-2.sql');
    // switch back to the first tab
    tabs[0].click();
    expect(document.querySelector('.tab.active').textContent).toContain('untitled.sql');
    expect(editorMock.setEditorText).toHaveBeenCalled();
    // close the second (clean) tab
    const second = document.querySelectorAll('.tab')[1];
    second.querySelector('.tab-close').click();
    expect(document.querySelectorAll('.tab')).toHaveLength(1);
  });

  it('protects unsaved tabs by replacing the close button with the dirty dot', () => {
    document.querySelector('.tab-new').click();
    editorState.doc = 'SELECT unsaved';
    // switching away persists the live editor text into the tab, making it dirty
    document.querySelectorAll('.tab')[0].click();
    const dirtyTab = [...document.querySelectorAll('.tab')].at(-1);
    expect(dirtyTab.querySelector('.tab-dirty')).toBeTruthy();
    expect(dirtyTab.querySelector('.tab-close')).toBeNull();
    // saving it (making it clean) brings the close button back and allows closing
    dirtyTab.click();
    document.getElementById('save-btn').click();
    const cleanTab = [...document.querySelectorAll('.tab')].at(-1);
    expect(cleanTab.querySelector('.tab-close')).toBeTruthy();
    cleanTab.querySelector('.tab-close').click();
    expect(document.querySelectorAll('.tab')).toHaveLength(1);
  });

  it('renames a tab on double-click', () => {
    const tab = document.querySelector('.tab.active');
    tab.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, cancelable: true }));
    const input = document.querySelector('.tab-rename');
    expect(input).toBeTruthy();
    input.value = 'revenue';
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    input.dispatchEvent(new Event('blur'));
    expect(document.querySelector('.tab.active').textContent).toContain('revenue.sql');
  });
});

describe('history popover', () => {
  it('lists runs and reopens one in a new tab', async () => {
    document.getElementById('history-btn').click();
    const items = document.querySelectorAll('.hist-item');
    expect(items.length).toBeGreaterThan(0);
    const tabsBefore = document.querySelectorAll('.tab').length;
    items[0].click();
    expect(document.querySelectorAll('.tab')).toHaveLength(tabsBefore + 1);
  });

  it('clears history', () => {
    document.getElementById('history-btn').click();
    document.querySelector('.popover-head .btn-ghost').click();
    document.getElementById('history-btn').click();
    expect(document.querySelector('.hist-empty')).toBeTruthy();
  });
});

describe('format', () => {
  it('formats the document through sql-formatter', () => {
    editorState.doc = 'select a,b from t where x=1';
    document.getElementById('format-btn').click();
    expect(editorState.doc).toContain('SELECT');
    expect(editorState.doc).toContain('FROM');
    expect(editorState.doc).toContain('WHERE');
  });
});

describe('appearance', () => {
  it('applies a new accent and disables the glow', async () => {
    document.getElementById('connection-btn').click();
    [...document.querySelectorAll('.menu-item')].find((b) => b.textContent.includes('Appearance')).click();
    const dlg = document.querySelector('.dialog');
    expect(dlg).toBeTruthy();
    dlg.querySelector('input[value="teal"]').click();
    dlg.querySelector('input[value="off"]').click();
    dlg.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(document.documentElement.style.getPropertyValue('--color-accent')).toBe('#57c2b3');
    expect(document.documentElement.style.getPropertyValue('--editor-glow')).toBe('var(--color-bg)');
    const settings = JSON.parse(localStorage.getItem('mallard.v1.settings'));
    expect(settings).toMatchObject({ accent: 'teal', glow: false });
  });
});

describe('help', () => {
  it('opens the help dialog from the corner button', async () => {
    document.getElementById('help-btn').click();
    expect(document.querySelector('.dialog-title').textContent).toBe('Help & shortcuts');
    expect(document.body.textContent).toContain('Trigger autocomplete');
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
  });
});

describe('drag & drop', () => {
  it('shows the overlay on file drag and imports dropped files', async () => {
    const overlay = document.getElementById('drop-overlay');
    const enter = new Event('dragenter', { bubbles: true });
    Object.defineProperty(enter, 'dataTransfer', { value: { types: ['Files'] } });
    window.dispatchEvent(enter);
    expect(overlay.hidden).toBe(false);

    const file = { name: 'drop.csv', arrayBuffer: async () => new ArrayBuffer(4) };
    const drop = new Event('drop', { bubbles: true, cancelable: true });
    Object.defineProperty(drop, 'dataTransfer', { value: { files: [file] } });
    window.dispatchEvent(drop);
    expect(overlay.hidden).toBe(true);
    await vi.waitFor(() => {
      if (!dbMock.importBuffer.mock.calls.length) throw new Error('not imported');
    });
    expect(dbMock.importBuffer.mock.calls[0][3]).toBe('drop');
  });
});

describe('results panel resize', () => {
  it('adjusts the panel height while dragging', () => {
    const resizer = document.getElementById('results-resizer');
    const results = document.getElementById('results');
    resizer.dispatchEvent(new MouseEvent('mousedown', { clientY: 500, bubbles: true, cancelable: true }));
    document.dispatchEvent(new MouseEvent('mousemove', { clientY: 300, bubbles: true }));
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(results.style.height).toBe('200px');
  });
});

describe('boot with a failing engine', () => {
  it('surfaces the failure and leaves the toolbar disabled instead of crashing', async () => {
    // Re-import main.js fresh with an initDB that rejects. The default suite
    // boots main.js in its own beforeAll with a resolving initDB, so we reset
    // modules and re-mock to isolate the failure path.
    vi.resetModules();
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.match(/<body>([\s\S]*)<script type="module"/)[1];
    localStorage.clear();

    dbMock.initDB.mockRejectedValueOnce(new Error('WASM boot failed'));
    dbMock.getCatalog.mockClear();

    await import('../src/main.js');

    // an error toast surfaces rather than an unhandled rejection crashing boot
    await vi.waitFor(() => {
      const errToast = document.querySelector('.toast.err');
      if (!errToast) throw new Error('no error toast');
      expect(errToast.textContent).toContain('Engine failed to start');
      expect(errToast.textContent).toContain('WASM boot failed');
    });
    // toolbar stays disabled (index.html ships the buttons disabled; boot never
    // enabled them because the engine never came up)
    expect(document.getElementById('run-btn').disabled).toBe(true);
    // schema was never refreshed because the engine isn't ready
    expect(dbMock.getCatalog).not.toHaveBeenCalled();
  });
});

describe('boot with a failing schema refresh', () => {
  it('surfaces the refresh failure and still enables the toolbar', async () => {
    vi.resetModules();
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    document.body.innerHTML = html.match(/<body>([\s\S]*)<script type="module"/)[1];
    localStorage.clear();

    dbMock.getCatalog.mockRejectedValueOnce(new Error('Catalog refresh failed'));

    await import('../src/main.js');

    await vi.waitFor(() => {
      const errToast = document.querySelector('.toast.err');
      if (!errToast) throw new Error('no error toast');
      expect(errToast.textContent).toContain('Could not load sources');
      expect(errToast.textContent).toContain('Catalog refresh failed');
    });
    // engine did start, so the toolbar is enabled
    expect(document.getElementById('run-btn').disabled).toBe(false);
  });
});
