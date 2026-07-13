// Source management: file uploads, pasted data, remote URLs, attached DBs, sample data.
import { importBuffer, importURL, dropTable, dropView, dropFile, attachRemoteDuckDB, detachDatabase, runStatement } from './db.js';
import { kindFromName, quoteIdent, splitStatements } from './sql-utils.js';
import { saveSourceFile, readSourceFile, deleteSourceFile, opfsAvailable } from './opfs.js';
import { getSources, setSources, getSettings, setSettings } from './store.js';
import { el, svgIcon, icons, toast, menu, dialog, field } from './ui.js';
import { SAMPLE_SQL, SAMPLE_QUERY } from './sample-data.js';

let hooks = { onSchemaChange: () => {}, onInsert: () => {}, onPreview: () => {}, onSampleLoaded: () => {} };
let catalog = [];
const expanded = new Set();

export function initSources(h) {
  hooks = { ...hooks, ...h };
}

export function setCatalog(cat) {
  catalog = cat;
}

// ── naming ───────────────────────────────────────────────
function sanitizeTableName(raw) {
  const base = raw.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'data';
  const taken = new Set(getSources().map((s) => s.table));
  for (const d of catalog) for (const t of d.tables) taken.add(t.name);
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}_${i}`)) i++;
  return `${base}_${i}`;
}

function sanitizeAlias(raw) {
  const base = (raw || 'remote').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '') || 'remote';
  const taken = new Set(getSources().filter((s) => s.type === 'attach').map((s) => s.table));
  if (!taken.has(base)) return base;
  let i = 2;
  while (taken.has(`${base}_${i}`)) i++;
  return `${base}_${i}`;
}

// ── restore on boot ──────────────────────────────────────
export async function restoreSources() {
  const sources = getSources();
  const kept = [];
  for (const s of sources) {
    try {
      if (s.type === 'file') {
        const buf = await readSourceFile(s.fileName);
        await importBuffer(s.fileName, buf, s.kind, s.table);
      } else if (s.type === 'url') {
        await importURL(s.url, s.kind, s.table);
      }
      kept.push(s);
    } catch (e) {
      console.warn('Failed to restore source', s, e);
      toast(`Could not restore ${s.table}: ${e.message}`, 'error');
    }
  }
  if (kept.length !== sources.length) setSources(kept);
}

// ── adding sources ───────────────────────────────────────
export async function addFiles(files) {
  let ok = 0;
  for (const file of files) {
    const kind = kindFromName(file.name);
    if (!kind) { toast(`${file.name}: unsupported type (use CSV, JSON or Parquet)`, 'error'); continue; }
    try {
      const buf = await file.arrayBuffer();
      const table = sanitizeTableName(file.name);
      const fileName = `${table}__${file.name}`;
      // registerFileBuffer transfers its buffer to the worker — hand it a copy
      await importBuffer(fileName, buf.slice(0), kind, table);
      if (opfsAvailable()) await saveSourceFile(fileName, buf);
      setSources([...getSources(), { id: crypto.randomUUID(), type: 'file', fileName, kind, table, label: file.name }]);
      ok++;
    } catch (e) {
      toast(`${file.name}: ${e.message}`, 'error', 6000);
    }
  }
  if (ok) {
    toast(`Imported ${ok} file${ok === 1 ? '' : 's'}`, 'ok');
    await hooks.onSchemaChange();
  }
}

export function openFilePicker() {
  const input = el('input', { type: 'file', multiple: true, accept: '.csv,.tsv,.txt,.json,.jsonl,.ndjson,.parquet,.gz,.zst,.bz2' });
  input.addEventListener('change', () => addFiles([...input.files]));
  input.click();
}

export function openPasteDialog() {
  const ta = el('textarea', { class: 'input', placeholder: 'id,name,amount\n1,Aurora Labs,2400\n2,Kestrel Media,1830' });
  const nameInput = el('input', { class: 'input', placeholder: 'pasted_data', value: '' });
  const fmt = el('div', { class: 'seg' },
    ...['csv', 'json'].map((f, i) => el('label', { class: 'seg-opt' },
      el('input', { type: 'radio', name: 'paste-fmt', value: f, checked: i === 0 }), f.toUpperCase())),
  );
  dialog({
    title: 'Paste data',
    body: 'Paste CSV or JSON text — it becomes a queryable table.',
    fields: [field('Data', ta), field('Format', fmt), field('Table name', nameInput)],
    actions: [
      { label: 'Cancel' },
      {
        label: 'Create table', primary: true,
        action: async () => {
          const text = ta.value.trim();
          if (!text) { toast('Paste some data first', 'error'); return true; }
          const kind = fmt.querySelector('input:checked').value;
          const table = sanitizeTableName(nameInput.value.trim() || 'pasted_data');
          const fileName = `${table}__pasted.${kind}`;
          try {
            const buf = new TextEncoder().encode(text);
            await importBuffer(fileName, buf.slice(0), kind, table);
            if (opfsAvailable()) await saveSourceFile(fileName, buf);
            setSources([...getSources(), { id: crypto.randomUUID(), type: 'file', fileName, kind, table, label: `${table} (pasted)` }]);
            toast(`Created table ${table}`, 'ok');
            await hooks.onSchemaChange();
          } catch (e) {
            toast(e.message, 'error', 6000);
            return true;
          }
        },
      },
    ],
  });
}

export function openURLDialog() {
  const urlInput = el('input', { class: 'input', placeholder: 'https://example.com/data.parquet' });
  const nameInput = el('input', { class: 'input', placeholder: 'inferred from URL' });
  dialog({
    title: 'Add data from URL',
    body: 'Query a remote CSV, JSON or Parquet file over HTTP(S). Parquet is fetched lazily with range requests. The server must allow CORS.',
    fields: [field('URL', urlInput), field('Table name (optional)', nameInput)],
    actions: [
      { label: 'Cancel' },
      {
        label: 'Add source', primary: true,
        action: async () => {
          const url = urlInput.value.trim();
          if (!url) { toast('Enter a URL', 'error'); return true; }
          const kind = kindFromName(url.split('?')[0]);
          if (!kind) { toast('URL must end in .csv, .json or .parquet', 'error'); return true; }
          const table = sanitizeTableName(nameInput.value.trim() || url.split('?')[0].split('/').pop());
          try {
            await importURL(url, kind, table);
            setSources([...getSources(), { id: crypto.randomUUID(), type: 'url', url, kind, table, label: url.split('/').pop() }]);
            toast(`Added ${table}`, 'ok');
            await hooks.onSchemaChange();
          } catch (e) {
            toast(e.message, 'error', 7000);
            return true;
          }
        },
      },
    ],
  });
}

export function openConnectDialog() {
  const urlInput = el('input', { class: 'input', placeholder: 'https://example.com/analytics.duckdb' });
  const aliasInput = el('input', { class: 'input', placeholder: 'remote' });
  dialog({
    title: 'Connect a database',
    fields: [
      field('Remote DuckDB file (HTTP/S)', urlInput),
      field('Alias', aliasInput),
      el('div', { class: 'dialog-note' },
        'Browsers cannot open raw TCP connections, so direct Postgres / MySQL connections are not possible from a fully in-browser app. You can attach a read-only DuckDB database served over HTTP(S), or add CSV / JSON / Parquet URLs as sources. A small HTTP proxy is the path to live Postgres — planned, not built yet.'),
    ],
    actions: [
      { label: 'Cancel' },
      {
        label: 'Attach', primary: true,
        action: async () => {
          const url = urlInput.value.trim();
          if (!url) { toast('Enter a database URL', 'error'); return true; }
          const alias = sanitizeAlias(aliasInput.value.trim());
          try {
            await attachRemoteDuckDB(url, alias);
            setSources([...getSources(), { id: crypto.randomUUID(), type: 'attach', url, table: alias, label: alias }]);
            toast(`Attached ${alias}`, 'ok');
            await hooks.onSchemaChange();
          } catch (e) {
            toast(e.message, 'error', 7000);
            return true;
          }
        },
      },
    ],
  });
}

const SAMPLE_TABLES = ['customers', 'orders', 'products'];

async function applySample() {
  for (const stmt of splitStatements(SAMPLE_SQL)) await runStatement(stmt);
  const settings = getSettings();
  if (!settings.sampleLoaded) {
    setSettings({ ...settings, sampleLoaded: true });
    hooks.onSampleLoaded(SAMPLE_QUERY);
  }
  toast('Sample dataset loaded: customers, orders, products', 'ok');
  await hooks.onSchemaChange();
}

// Drop file/URL sources whose tables are about to be overwritten, including their
// OPFS bytes — otherwise the old data silently resurrects on the next reload.
async function forgetSourcesNamed(names) {
  const conflicts = getSources().filter((s) => names.includes(s.table) && (s.type === 'file' || s.type === 'url'));
  for (const s of conflicts) {
    if (s.type === 'file') {
      await dropFile(s.fileName);
      await deleteSourceFile(s.fileName);
    } else {
      await dropView(s.table);
    }
  }
  const ids = new Set(conflicts.map((s) => s.id));
  if (ids.size) setSources(getSources().filter((s) => !ids.has(s.id)));
}

export async function loadSample() {
  try {
    const res = await runStatement(`
      SELECT table_name FROM duckdb_tables() WHERE database_name = 'memory' AND schema_name = 'main'
      UNION SELECT view_name FROM duckdb_views() WHERE database_name = 'memory' AND schema_name = 'main'
    `);
    const existing = new Set(res.rows.map((r) => r[0]));
    for (const s of getSources()) existing.add(s.table);
    const conflicts = SAMPLE_TABLES.filter((t) => existing.has(t));
    if (!conflicts.length) {
      await applySample();
      return;
    }
    dialog({
      title: 'Replace existing tables?',
      body: `The sample dataset uses table names you already have: ${conflicts.join(', ')}. `
        + `Loading it will overwrite ${conflicts.length === 1 ? 'that table and its' : 'those tables and their'} current contents.`,
      actions: [
        { label: 'Cancel' },
        {
          label: 'Overwrite & load', primary: true,
          action: async () => {
            try {
              await forgetSourcesNamed(conflicts);
              await applySample();
            } catch (e) {
              toast(e.message, 'error', 6000);
            }
          },
        },
      ],
    });
  } catch (e) {
    toast(e.message, 'error', 6000);
  }
}

export function openAddMenu(anchor) {
  menu([
    { label: 'Upload CSV / files', icon: icons.upload, action: openFilePicker },
    { label: 'Paste data as text', icon: icons.paste, action: openPasteDialog },
    { label: 'Add from URL', icon: icons.link, action: openURLDialog },
    'sep',
    { label: 'Connect a database', icon: icons.db, action: openConnectDialog },
    { label: 'Load sample dataset', icon: icons.table, action: loadSample },
  ], anchor);
}

// ── removal ──────────────────────────────────────────────
async function removeSource(s) {
  try {
    if (s.type === 'file') {
      await dropTable(s.table);
      await dropFile(s.fileName);
      await deleteSourceFile(s.fileName);
    } else if (s.type === 'url') {
      await dropView(s.table);
    } else if (s.type === 'attach') {
      await detachDatabase(s.table);
    }
    setSources(getSources().filter((x) => x.id !== s.id));
    await hooks.onSchemaChange();
  } catch (e) {
    toast(e.message, 'error', 6000);
  }
}

// ── sidebar rendering ────────────────────────────────────
const FILE_ICON_KIND = { csv: 'CSV', tsv: 'TSV', txt: 'TXT', json: 'JSON', jsonl: 'JSONL', ndjson: 'NDJSON', parquet: 'PARQUET' };

function columnRows(table) {
  return table.columns.map((c) => el('div', { class: 'src-col-row' },
    el('span', {}, c.name),
    el('span', { class: 'src-col-type' }, c.type.toLowerCase())));
}

function findTable(name) {
  for (const d of catalog) {
    if (d.database !== 'memory') continue;
    for (const t of d.tables) if (t.name === name) return t;
  }
  return null;
}

export function renderSidebar() {
  const sidebar = document.getElementById('sidebar');
  sidebar.replaceChildren();
  const sources = getSources();
  const fileSources = sources.filter((s) => s.type === 'file' || s.type === 'url');
  const fileTables = new Set(fileSources.map((s) => s.table));
  const attached = sources.filter((s) => s.type === 'attach');
  const localTables = (catalog.find((d) => d.database === 'memory')?.tables || []).filter((t) => !fileTables.has(t.name));
  const attachedDBs = catalog.filter((d) => d.database !== 'memory');

  const isEmpty = !fileSources.length && !localTables.length && !attachedDBs.length;

  const head = el('div', { class: 'sidebar-head' },
    el('span', { class: 'sidebar-title' }, 'Sources'),
    !isEmpty && el('button', {
      class: 'btn btn-secondary btn-icon sidebar-add', 'data-tip': 'Add source', 'data-tip-pos': 'bottom',
      onclick: (e) => openAddMenu(e.currentTarget),
    }, svgIcon(icons.plus, { size: 14, stroke: 2 })),
  );
  sidebar.append(head);

  if (isEmpty) {
    sidebar.append(el('div', { class: 'sidebar-empty' },
      el('div', { class: 'sidebar-empty-icon' }, svgIcon(icons.db, { size: 24, stroke: 1.6 })),
      el('p', { class: 'sidebar-empty-text' }, 'No sources connected yet. Add data to start querying.'),
      el('button', { class: 'btn btn-primary btn-block', onclick: openFilePicker },
        svgIcon(icons.upload, { size: 16 }), 'Upload CSV / files'),
      el('button', { class: 'btn btn-secondary btn-block', onclick: openPasteDialog },
        svgIcon(icons.paste, { size: 16, stroke: 1.6 }), 'Paste data as text'),
      el('button', { class: 'btn btn-secondary btn-block', onclick: openConnectDialog },
        svgIcon(icons.db, { size: 16, stroke: 1.6 }), 'Connect a database'),
      el('button', { class: 'btn btn-secondary btn-block', onclick: loadSample },
        svgIcon(icons.table, { size: 16, stroke: 1.6 }), 'Load a sample dataset'),
      el('div', { class: 'sidebar-empty-foot' }, 'CSV · JSON · Parquet · remote DuckDB'),
    ));
    return;
  }

  const scroll = el('div', { class: 'sidebar-scroll' });

  if (fileSources.length) {
    scroll.append(el('div', { class: 'src-section' }, 'Files'));
    for (const s of fileSources) {
      const key = `src:${s.id}`;
      const table = findTable(s.table);
      const row = el('div', {
        class: `src-row ${expanded.has(key) ? 'active' : ''}`,
        title: 'Click to browse columns · double-click to preview rows',
        onclick: () => { expanded.has(key) ? expanded.delete(key) : expanded.add(key); renderSidebar(); },
        ondblclick: () => hooks.onPreview(quoteIdent(s.table)),
      },
      svgIcon(s.type === 'url' ? icons.link : icons.file, { size: 15 }),
      el('span', { class: 'src-name' }, s.label || s.table),
      el('button', {
        class: 'src-action', title: 'Remove source',
        onclick: (e) => { e.stopPropagation(); removeSource(s); },
      }, svgIcon(icons.trash, { size: 13, stroke: 1.8 })),
      el('span', { class: 'src-kind' }, s.type === 'url' ? 'URL' : (FILE_ICON_KIND[s.kind] || s.kind.toUpperCase())),
      );
      scroll.append(row);
      if (expanded.has(key) && table) scroll.append(...columnRows(table));
    }
  }

  scroll.append(el('div', { class: 'src-section' }, 'Databases'));

  // local in-memory duckdb
  const localClosedKey = 'db:memory:closed';
  const localOpen = !expanded.has(localClosedKey);
  const localCaret = svgIcon(icons.chevron, { size: 11, stroke: 2.2 });
  localCaret.classList.add('src-caret', localOpen ? 'open' : 'closed');
  scroll.append(el('div', {
    class: 'src-row',
    onclick: () => {
      localOpen ? expanded.add(localClosedKey) : expanded.delete(localClosedKey);
      renderSidebar();
    },
  },
  localCaret,
  svgIcon(icons.db, { size: 15 }),
  el('span', { class: 'src-name', style: 'font-weight:500' }, 'local'),
  el('span', { class: 'src-dot' }),
  ));
  if (localOpen) {
    for (const t of localTables) {
      const tkey = `tbl:${t.name}`;
      scroll.append(el('div', {
        class: `src-row src-table-row ${expanded.has(tkey) ? 'active' : ''}`,
        title: 'Click to browse columns · double-click to preview rows',
        onclick: () => { expanded.has(tkey) ? expanded.delete(tkey) : expanded.add(tkey); renderSidebar(); },
        ondblclick: () => hooks.onPreview(quoteIdent(t.name)),
      },
      svgIcon(icons.table, { size: 14, stroke: 1.6 }),
      el('span', { class: 'src-name' }, t.fullName),
      ));
      if (expanded.has(tkey)) scroll.append(...columnRows(t));
    }
    if (!localTables.length) {
      scroll.append(el('div', { class: 'src-col-row', style: 'padding-left:32px' },
        el('span', { class: 'src-col-type' }, 'no tables yet')));
    }
  }

  // attached databases
  for (const d of attachedDBs) {
    const src = attached.find((s) => s.table === d.database);
    const dkey = `db:${d.database}`;
    const open = expanded.has(dkey);
    const caret = svgIcon(icons.chevron, { size: 11, stroke: 2.2 });
    caret.classList.add('src-caret', open ? 'open' : 'closed');
    scroll.append(el('div', {
      class: 'src-row',
      onclick: () => { open ? expanded.delete(dkey) : expanded.add(dkey); renderSidebar(); },
    },
    caret,
    svgIcon(icons.db, { size: 15 }),
    el('span', { class: 'src-name', style: 'font-weight:500' }, d.database),
    src && el('button', {
      class: 'src-action', title: 'Detach database',
      onclick: (e) => { e.stopPropagation(); removeSource(src); },
    }, svgIcon(icons.trash, { size: 13, stroke: 1.8 })),
    el('span', { class: 'src-dot' }),
    ));
    if (open) {
      for (const t of d.tables) {
        const tkey = `tbl:${d.database}.${t.fullName}`;
        const qualified = `${quoteIdent(d.database)}.${quoteIdent(t.schema)}.${quoteIdent(t.name)}`;
        scroll.append(el('div', {
          class: `src-row src-table-row ${expanded.has(tkey) ? 'active' : ''}`,
          onclick: () => { expanded.has(tkey) ? expanded.delete(tkey) : expanded.add(tkey); renderSidebar(); },
          ondblclick: () => hooks.onPreview(qualified),
        },
        svgIcon(icons.table, { size: 14, stroke: 1.6 }),
        el('span', { class: 'src-name' }, t.fullName),
        ));
        if (expanded.has(tkey)) scroll.append(...columnRows(t));
      }
    }
  }

  sidebar.append(scroll);
}
