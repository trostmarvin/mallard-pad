import { describe, it, expect, vi, beforeEach } from 'vitest';

const dbMock = vi.hoisted(() => ({
  importBuffer: vi.fn(async () => {}),
  importURL: vi.fn(async () => {}),
  dropTable: vi.fn(async () => {}),
  dropView: vi.fn(async () => {}),
  dropFile: vi.fn(async () => {}),
  attachRemoteDuckDB: vi.fn(async () => {}),
  detachDatabase: vi.fn(async () => {}),
  runStatement: vi.fn(async () => ({ rows: [] })),
}));
const opfsMock = vi.hoisted(() => ({
  opfsAvailable: vi.fn(() => true),
  saveSourceFile: vi.fn(async () => {}),
  readSourceFile: vi.fn(async () => new TextEncoder().encode('a,b\n1,2').buffer),
  deleteSourceFile: vi.fn(async () => {}),
}));

vi.mock('../src/db.js', () => dbMock);
vi.mock('../src/opfs.js', () => opfsMock);

import { initSources, setCatalog, renderSidebar, restoreSources, addFiles, openPasteDialog, openURLDialog, openConnectDialog, loadSample, openAddMenu } from '../src/sources.js';
import { getSources, setSources, setSettings } from '../src/store.js';
import { SAMPLE_SQL } from '../src/sample-data.js';
import { splitStatements } from '../src/sql-utils.js';

const hooks = {
  onSchemaChange: vi.fn(async () => {}),
  onPreview: vi.fn(),
  onSampleLoaded: vi.fn(),
};

function fakeFile(name, content = 'a,b\n1,2') {
  const buf = new TextEncoder().encode(content).buffer;
  return { name, arrayBuffer: async () => buf, _buf: buf };
}

function flush() {
  return new Promise((r) => setTimeout(r, 0));
}

beforeEach(() => {
  localStorage.clear();
  vi.clearAllMocks();
  document.body.innerHTML = '<aside id="sidebar"></aside><div id="overlay-root"></div><div id="toast-root"></div>';
  initSources(hooks);
  setCatalog([]);
});

describe('addFiles', () => {
  it('imports supported files, persists to OPFS with an intact copy, and updates sources', async () => {
    const f = fakeFile('Orders Q1.csv');
    await addFiles([f]);
    expect(dbMock.importBuffer).toHaveBeenCalledWith('orders_q1__Orders Q1.csv', expect.anything(), 'csv', 'orders_q1');
    // the DB gets a copy; OPFS receives the original, still-attached buffer
    const opfsBuf = opfsMock.saveSourceFile.mock.calls[0][1];
    expect(opfsBuf).toBe(f._buf);
    expect(dbMock.importBuffer.mock.calls[0][1]).not.toBe(f._buf);
    expect(getSources()).toHaveLength(1);
    expect(getSources()[0]).toMatchObject({ type: 'file', table: 'orders_q1', kind: 'csv' });
    expect(hooks.onSchemaChange).toHaveBeenCalled();
    expect(document.querySelector('.toast.ok').textContent).toBe('Imported 1 file');
  });

  it('rejects unsupported extensions with a toast', async () => {
    await addFiles([fakeFile('report.xlsx')]);
    expect(dbMock.importBuffer).not.toHaveBeenCalled();
    expect(getSources()).toHaveLength(0);
    expect(document.querySelector('.toast.err').textContent).toContain('unsupported type');
  });

  it('deduplicates table names against existing sources', async () => {
    setSources([{ id: 'x', type: 'file', table: 'orders', kind: 'csv', fileName: 'f' }]);
    await addFiles([fakeFile('orders.csv')]);
    expect(dbMock.importBuffer.mock.calls[0][3]).toBe('orders_2');
  });

  it('surfaces import errors per file and keeps going', async () => {
    dbMock.importBuffer.mockRejectedValueOnce(new Error('bad csv'));
    await addFiles([fakeFile('bad.csv'), fakeFile('good.csv')]);
    expect(document.querySelector('.toast.err').textContent).toContain('bad csv');
    expect(getSources()).toHaveLength(1);
  });
});

describe('restoreSources', () => {
  it('re-imports file and url sources, dropping ones that fail', async () => {
    setSources([
      { id: '1', type: 'file', fileName: 'a__a.csv', kind: 'csv', table: 'a' },
      { id: '2', type: 'url', url: 'https://x/y.parquet', kind: 'parquet', table: 'y' },
      { id: '3', type: 'file', fileName: 'gone__gone.csv', kind: 'csv', table: 'gone' },
    ]);
    opfsMock.readSourceFile.mockImplementation(async (name) => {
      if (name.startsWith('gone')) throw new Error('missing');
      return new ArrayBuffer(2);
    });
    await restoreSources();
    expect(dbMock.importBuffer).toHaveBeenCalledTimes(1);
    expect(dbMock.importURL).toHaveBeenCalledWith('https://x/y.parquet', 'parquet', 'y');
    expect(getSources().map((s) => s.id)).toEqual(['1', '2']);
    expect(document.querySelector('.toast.err').textContent).toContain('gone');
  });
});

describe('paste dialog', () => {
  it('creates a table from pasted CSV', async () => {
    openPasteDialog();
    document.querySelector('textarea.input').value = 'id,name\n1,x';
    document.querySelector('input[placeholder="pasted_data"]').value = 'My Data';
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(dbMock.importBuffer).toHaveBeenCalledWith('my_data__pasted.csv', expect.anything(), 'csv', 'my_data');
    expect(opfsMock.saveSourceFile).toHaveBeenCalled();
    expect(getSources()[0].label).toBe('my_data (pasted)');
    expect(document.querySelector('.dialog-backdrop')).toBeNull();
  });

  it('requires text and keeps the dialog open otherwise', async () => {
    openPasteDialog();
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(document.querySelector('.dialog-backdrop')).toBeTruthy();
    expect(document.querySelector('.toast.err').textContent).toBe('Paste some data first');
  });

  it('stays open and reports engine errors', async () => {
    dbMock.importBuffer.mockRejectedValueOnce(new Error('parse fail'));
    openPasteDialog();
    document.querySelector('textarea.input').value = 'broken';
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(document.querySelector('.toast.err').textContent).toBe('parse fail');
    expect(document.querySelector('.dialog-backdrop')).toBeTruthy();
  });
});

describe('URL dialog', () => {
  it('adds a remote view from a parquet URL', async () => {
    openURLDialog();
    document.querySelector('input.input').value = 'https://x.test/events.parquet?sig=1';
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(dbMock.importURL).toHaveBeenCalledWith('https://x.test/events.parquet?sig=1', 'parquet', 'events');
    expect(getSources()[0]).toMatchObject({ type: 'url', kind: 'parquet' });
  });

  it('rejects URLs without a recognizable format', async () => {
    openURLDialog();
    document.querySelector('input.input').value = 'https://x.test/api/data';
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(dbMock.importURL).not.toHaveBeenCalled();
    expect(document.querySelector('.toast.err').textContent).toContain('must end in');
  });
});

describe('connect dialog', () => {
  it('attaches a remote duckdb with a sanitized alias', async () => {
    openConnectDialog();
    document.querySelector('input.input').value = 'https://x.test/warehouse.duckdb';
    document.querySelectorAll('input.input')[1].value = 'My Warehouse';
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(dbMock.attachRemoteDuckDB).toHaveBeenCalledWith('https://x.test/warehouse.duckdb', 'my_warehouse');
    expect(getSources()[0]).toMatchObject({ type: 'attach', table: 'my_warehouse' });
  });

  it('deduplicates the default alias when an attach source already exists', async () => {
    setSources([{ id: 'a1', type: 'attach', url: 'https://x.test/first.duckdb', kind: '', table: 'remote', label: 'remote' }]);
    openConnectDialog();
    document.querySelector('input.input').value = 'https://x.test/second.duckdb';
    // leave alias blank so the default 'remote' is used; it should dedupe to remote_2
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(dbMock.attachRemoteDuckDB).toHaveBeenCalledWith('https://x.test/second.duckdb', 'remote_2');
  });
});

describe('loadSample', () => {
  it('loads directly when no names collide and fires onSampleLoaded once', async () => {
    setSettings({ accent: 'blurple', glow: true, sampleLoaded: false });
    dbMock.runStatement.mockResolvedValue({ rows: [] });
    await loadSample();
    const sampleStatements = splitStatements(SAMPLE_SQL);
    // 1 catalog probe + N sample statements
    expect(dbMock.runStatement).toHaveBeenCalledTimes(1 + sampleStatements.length);
    expect(hooks.onSampleLoaded).toHaveBeenCalledOnce();
    await loadSample();
    expect(hooks.onSampleLoaded).toHaveBeenCalledOnce();
  });

  it('asks before overwriting and does nothing on cancel', async () => {
    dbMock.runStatement.mockResolvedValue({ rows: [['customers']] });
    await loadSample();
    expect(document.querySelector('.dialog-title').textContent).toBe('Replace existing tables?');
    expect(document.querySelector('.dialog-body').textContent).toContain('customers');
    const calls = dbMock.runStatement.mock.calls.length;
    document.querySelector('.dialog-actions .btn-secondary').click();
    await flush();
    expect(dbMock.runStatement.mock.calls.length).toBe(calls);
    expect(document.querySelector('.dialog-backdrop')).toBeNull();
  });

  it('on confirm removes conflicting sources (including OPFS bytes) then loads', async () => {
    setSources([
      { id: 'p', type: 'file', fileName: 'customers__pasted.csv', kind: 'csv', table: 'customers' },
      { id: 'u', type: 'url', url: 'https://x/orders.csv', kind: 'csv', table: 'orders' },
      { id: 'k', type: 'file', fileName: 'keep__keep.csv', kind: 'csv', table: 'keep' },
    ]);
    dbMock.runStatement.mockResolvedValue({ rows: [] });
    await loadSample();
    document.querySelector('.dialog-actions .btn-primary').click();
    await flush();
    expect(dbMock.dropFile).toHaveBeenCalledWith('customers__pasted.csv');
    expect(opfsMock.deleteSourceFile).toHaveBeenCalledWith('customers__pasted.csv');
    expect(dbMock.dropView).toHaveBeenCalledWith('orders');
    expect(getSources().map((s) => s.id)).toEqual(['k']);
    expect(document.querySelector('.toast.ok').textContent).toContain('Sample dataset loaded');
  });
});

describe('renderSidebar', () => {
  it('shows the empty state when there is nothing', () => {
    renderSidebar();
    expect(document.querySelector('.sidebar-empty')).toBeTruthy();
    expect(document.body.textContent).toContain('No sources connected yet');
  });

  it('lists file sources with kind badges and expands columns on click', () => {
    setSources([{ id: 'f1', type: 'file', fileName: 'x__orders.csv', kind: 'csv', table: 'orders', label: 'orders.csv' }]);
    setCatalog([{
      database: 'memory',
      tables: [{ name: 'orders', schema: 'main', fullName: 'orders', columns: [{ name: 'id', type: 'INTEGER' }] }],
    }]);
    renderSidebar();
    const row = document.querySelector('.src-row');
    expect(row.textContent).toContain('orders.csv');
    expect(row.querySelector('.src-kind').textContent).toBe('CSV');
    expect(document.body.textContent).not.toContain('integer');
    row.click();
    expect(document.body.textContent).toContain('integer');
    document.querySelector('.src-row').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(hooks.onPreview).toHaveBeenCalledWith('"orders"');
  });

  it('lists SQL-created tables under the local database and toggles it', () => {
    setCatalog([{
      database: 'memory',
      tables: [{ name: 'customers', schema: 'main', fullName: 'customers', columns: [{ name: 'id', type: 'INTEGER' }] }],
    }]);
    renderSidebar();
    expect(document.querySelector('.src-table-row').textContent).toContain('customers');
    document.querySelector('.src-row').click(); // collapse local
    expect(document.querySelector('.src-table-row')).toBeNull();
    document.querySelector('.src-row').click(); // expand again
    expect(document.querySelector('.src-table-row')).toBeTruthy();
  });

  it('renders attached databases with a detach action', async () => {
    setSources([{ id: 'a1', type: 'attach', url: 'https://x/w.duckdb', table: 'warehouse' }]);
    setCatalog([
      { database: 'memory', tables: [] },
      { database: 'warehouse', tables: [{ name: 'users', schema: 'main', fullName: 'users', columns: [{ name: 'id', type: 'BIGINT' }] }] },
    ]);
    renderSidebar();
    const dbRows = [...document.querySelectorAll('.src-row')];
    const wh = dbRows.find((r) => r.textContent.includes('warehouse'));
    wh.click(); // expand
    const tableRow = [...document.querySelectorAll('.src-table-row')].find((r) => r.textContent.includes('users'));
    tableRow.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    expect(hooks.onPreview).toHaveBeenCalledWith('"warehouse"."main"."users"');
    const detach = document.querySelector('.src-action');
    detach.click();
    await flush();
    expect(dbMock.detachDatabase).toHaveBeenCalledWith('warehouse');
    expect(getSources()).toHaveLength(0);
  });

  it('removes a file source via its trash action', async () => {
    setSources([{ id: 'f1', type: 'file', fileName: 'x__a.csv', kind: 'csv', table: 'a', label: 'a.csv' }]);
    setCatalog([{ database: 'memory', tables: [] }]);
    renderSidebar();
    document.querySelector('.src-action').click();
    await flush();
    expect(dbMock.dropTable).toHaveBeenCalledWith('a');
    expect(dbMock.dropFile).toHaveBeenCalledWith('x__a.csv');
    expect(opfsMock.deleteSourceFile).toHaveBeenCalledWith('x__a.csv');
    expect(getSources()).toHaveLength(0);
  });
});

describe('openAddMenu', () => {
  it('offers all source kinds', () => {
    const anchor = document.body.appendChild(document.createElement('button'));
    openAddMenu(anchor);
    const labels = [...document.querySelectorAll('.menu-item')].map((b) => b.textContent);
    expect(labels).toEqual([
      'Upload CSV / files',
      'Paste data as text',
      'Add from URL',
      'Connect a database',
      'Load sample dataset',
    ]);
  });
});
