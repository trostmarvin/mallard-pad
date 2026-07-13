// Mallard Pad — fully in-browser SQL sandbox on DuckDB-WASM.
import './styles.css';
import { initDB, runStatement, getCatalog, duckdbVersion } from './db.js';
import { splitStatements } from './sql-utils.js';
import { createEditor, updateEditorSchema, getEditorText, getSelectionText, setEditorText } from './editor.js';
import { initSources, restoreSources, renderSidebar, setCatalog, openConnectDialog, addFiles } from './sources.js';
import { showResults, showError, render as renderResults } from './results.js';
import { getTabs, setTabs, getHistory, setHistory, getSettings, setSettings } from './store.js';
import { el, toast, menu, dialog, field, icons, showFloating, closeFloating } from './ui.js';
import { format } from 'sql-formatter';

const isMac = /Mac|iP(hone|ad|od)/.test(navigator.platform);

// ── appearance (design props: accent / glow) ─────────────
const ACCENTS = {
  blurple: { a: '#9184d9', a300: '#d2cefd', a500: '#968ae0', a700: '#5d5294', a800: '#423a6a', a900: '#2b2741' },
  teal:    { a: '#57c2b3', a300: '#b6e8e0', a500: '#4bb2a3', a700: '#2e6c63', a800: '#234b45', a900: '#17322e' },
  amber:   { a: '#d8a24e', a300: '#f0d6a4', a500: '#c88f3e', a700: '#8a6127', a800: '#5e451f', a900: '#3a2c15' },
  rose:    { a: '#d9769a', a300: '#f3c3d5', a500: '#c96485', a700: '#8a4359', a800: '#5f2f3f', a900: '#3a1f29' },
};

function applyAppearance() {
  const { accent, glow } = getSettings();
  const t = ACCENTS[accent] || ACCENTS.blurple;
  const r = document.documentElement.style;
  r.setProperty('--color-accent', t.a);
  r.setProperty('--color-accent-300', t.a300);
  r.setProperty('--color-accent-500', t.a500);
  r.setProperty('--color-accent-700', t.a700);
  r.setProperty('--color-accent-800', t.a800);
  r.setProperty('--color-accent-900', t.a900);
  r.setProperty('--color-accent-2-200', t.a300);
  r.setProperty('--editor-glow', glow
    ? `radial-gradient(130% 95% at 26% 0%, color-mix(in srgb, ${t.a} 16%, var(--color-bg)) 0%, var(--color-bg) 58%)`
    : 'var(--color-bg)');
}

function openAppearanceDialog() {
  const s = getSettings();
  const accentSeg = el('div', { class: 'seg' },
    ...Object.keys(ACCENTS).map((name) => el('label', { class: 'seg-opt' },
      el('input', { type: 'radio', name: 'accent', value: name, checked: s.accent === name }), name)),
  );
  const glowSeg = el('div', { class: 'seg' },
    ...[['on', true], ['off', false]].map(([label, val]) => el('label', { class: 'seg-opt' },
      el('input', { type: 'radio', name: 'glow', value: label, checked: s.glow === val }), label)),
  );
  dialog({
    title: 'Appearance',
    fields: [field('Accent', accentSeg), field('Editor glow', glowSeg)],
    actions: [
      { label: 'Done', primary: true,
        action: () => {
          setSettings({
            ...getSettings(),
            accent: accentSeg.querySelector('input:checked').value,
            glow: glowSeg.querySelector('input:checked').value === 'on',
          });
          applyAppearance();
        } },
    ],
  });
}

// ── editor tabs ──────────────────────────────────────────
let tabs = [];        // [{id, name, content, saved}]
let activeTabId = null;
let editor = null;
let suppressChange = false;

function newTabName() {
  const taken = new Set(tabs.map((t) => t.name));
  if (!taken.has('untitled.sql')) return 'untitled.sql';
  let i = 2;
  while (taken.has(`untitled-${i}.sql`)) i++;
  return `untitled-${i}.sql`;
}

function activeTab() {
  return tabs.find((t) => t.id === activeTabId);
}

function persistTabs() {
  setTabs({ list: tabs, activeId: activeTabId });
}

function addTab(name = null, content = '') {
  const tab = { id: crypto.randomUUID(), name: name || newTabName(), content, saved: content };
  tabs.push(tab);
  switchTab(tab.id);
  return tab;
}

function switchTab(id) {
  const prev = activeTab();
  if (prev && editor) prev.content = getEditorText(editor);
  activeTabId = id;
  const tab = activeTab();
  if (editor) {
    suppressChange = true;
    setEditorText(editor, tab.content);
    suppressChange = false;
  }
  persistTabs();
  renderTabbar();
}

function closeTab(id) {
  const idx = tabs.findIndex((t) => t.id === id);
  if (idx === -1) return;
  const tab = tabs[idx];
  const content = tab.id === activeTabId && editor ? getEditorText(editor) : tab.content;
  if (content.trim() && content !== tab.saved && !confirm(`Close ${tab.name}? Unsaved changes will be lost.`)) return;
  tabs.splice(idx, 1);
  if (!tabs.length) addTab();
  else if (id === activeTabId) switchTab(tabs[Math.max(0, idx - 1)].id);
  else { persistTabs(); renderTabbar(); }
}

function renameTab(tab, tabEl) {
  const input = el('input', { class: 'tab-rename', value: tab.name });
  tabEl.replaceChildren(input);
  input.focus();
  input.select();
  const commit = () => {
    const v = input.value.trim();
    if (v) tab.name = v.endsWith('.sql') ? v : `${v}.sql`;
    persistTabs();
    renderTabbar();
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    if (e.key === 'Escape') { input.removeEventListener('blur', commit); renderTabbar(); }
  });
}

function renderTabbar() {
  const bar = document.getElementById('tabbar');
  bar.replaceChildren();
  for (const tab of tabs) {
    const dirty = tab.id === activeTabId && editor
      ? getEditorText(editor) !== tab.saved
      : tab.content !== tab.saved;
    const tabEl = el('button', {
      class: `tab ${tab.id === activeTabId ? 'active' : ''}`,
      onclick: () => { if (tab.id !== activeTabId) switchTab(tab.id); },
      ondblclick: (e) => { e.preventDefault(); renameTab(tab, tabEl); },
      title: 'Double-click to rename',
    },
    tab.name,
    dirty
      ? el('span', { class: 'tab-dirty' })
      : el('span', {
        class: 'tab-close', title: 'Close tab',
        onclick: (e) => { e.stopPropagation(); closeTab(tab.id); },
        html: '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
      }),
    );
    bar.append(tabEl);
  }
  bar.append(el('button', {
    class: 'btn btn-icon tab-new', title: 'New query',
    onclick: () => addTab(),
    html: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  }));
}

let autosaveTimer = null;
function onEditorChange() {
  if (suppressChange) return;
  clearTimeout(autosaveTimer);
  autosaveTimer = setTimeout(() => {
    const tab = activeTab();
    if (tab && editor) { tab.content = getEditorText(editor); persistTabs(); }
  }, 400);
  // dirty dot updates cheaply
  renderTabbar();
}

function saveActiveTab() {
  const tab = activeTab();
  if (!tab || !editor) return;
  tab.content = getEditorText(editor);
  tab.saved = tab.content;
  persistTabs();
  renderTabbar();
  toast(`Saved ${tab.name}`, 'ok', 1800);
}

// ── schema / sidebar refresh ─────────────────────────────
async function refreshSchema() {
  const catalog = await getCatalog();
  setCatalog(catalog);
  renderSidebar();
  const schema = {};
  for (const d of catalog) {
    for (const t of d.tables) {
      const cols = t.columns.map((c) => c.name);
      if (d.database === 'memory') schema[t.fullName] = cols;
      else schema[`${d.database}.${t.fullName}`] = cols;
    }
  }
  if (editor) updateEditorSchema(editor, schema);
}

// ── running queries ──────────────────────────────────────
let running = false;

function isBareCount(res) {
  // TRAP: this misclassifies a legitimate `SELECT count(*) AS "Count"` — any
  // single-column result set whose one column is literally named `Count` is
  // treated as a "rows affected" tally rather than a real result set, so it is
  // never rendered as a table. This is the shape DuckDB returns for DML row
  // counts, so we accept the false positive rather than plumb through a
  // statement-kind flag. Renaming the column (e.g. `AS n`) side-steps it.
  return res.columns.length === 1 && res.columns[0] === 'Count';
}

async function runSQL(sqlText) {
  if (running) return;
  const script = sqlText.trim();
  if (!script) return;
  running = true;
  const runBtn = document.getElementById('run-btn');
  runBtn.disabled = true;
  const t0 = performance.now();
  const statements = splitStatements(script);
  // Accumulate outside the try so the catch/finally can still render whatever
  // ran before a later statement failed (statements 1…N-1 commit individually).
  const resultSets = [];
  let affected = 0;
  let plainOk = 0;
  let ranCount = 0;   // statements that executed successfully
  let failure = null; // { message } if a statement threw
  // finally guarantees the re-entrancy lock is released even if a render/history
  // call below throws — otherwise `running` would stay true and wedge the button.
  try {
    try {
      for (const stmt of statements) {
        const res = await runStatement(stmt);
        if (isBareCount(res)) {
          affected += Number(res.rows[0]?.[0] ?? 0);
          plainOk++;
        } else if (res.columns.length > 0) {
          resultSets.push({ ...res, label: `Result ${resultSets.length + 1}` });
        } else {
          plainOk++;
        }
        ranCount++;
      }
    } catch (e) {
      failure = { message: String(e.message || e).replace(/^Error:\s*/, '') };
    }

    const totalMs = performance.now() - t0;
    const totalRows = resultSets.reduce((n, r) => n + r.rowCount, 0);

    if (failure) {
      // A statement failed. If earlier statements already produced result sets,
      // keep them on screen (they ran and committed) and surface the error as a
      // toast rather than blowing the whole panel away with showError.
      const failedAt = ranCount + 1;
      const detail = `Statement ${failedAt} of ${statements.length} failed: ${failure.message}`;
      if (resultSets.length) {
        showResults(resultSets, { status: `${ranCount} statement${ranCount === 1 ? '' : 's'} ran · ${detail}` });
        toast(detail, 'error', 10000);
      } else if (ranCount > 0) {
        // Earlier statements ran but produced no result sets (DDL/DML) — show a
        // status line noting they ran, plus the error.
        const parts = [`${ranCount} statement${ranCount === 1 ? '' : 's'} ran`];
        if (affected) parts.push(`${affected.toLocaleString('en-US')} rows affected`);
        showError(`${parts.join(' · ')}\n${detail}`);
      } else {
        showError(failure.message);
      }
      pushHistory({ sql: script, ts: Date.now(), ms: Math.round(totalMs), rows: totalRows, ok: false });
    } else if (resultSets.length) {
      showResults(resultSets);
      pushHistory({ sql: script, ts: Date.now(), ms: Math.round(totalMs), rows: totalRows, ok: true });
    } else {
      const parts = [`${statements.length} statement${statements.length === 1 ? '' : 's'} OK`];
      if (affected) parts.push(`${affected.toLocaleString('en-US')} rows affected`);
      showResults([], { status: parts.join(' · ') });
      pushHistory({ sql: script, ts: Date.now(), ms: Math.round(totalMs), rows: totalRows, ok: true });
    }

    // Schema must refresh after EVERY run, success or failure — e.g.
    // `CREATE TABLE a; SELECT bad;` creates `a` even though the run fails, and
    // the sidebar/autocomplete must reflect it. Guarded on engineReady so it
    // can't run (or throw) before the engine finished booting.
    if (engineReady) {
      try {
        await refreshSchema();
      } catch (e) {
        console.error('Schema refresh failed:', e);
      }
    }
  } finally {
    running = false;
    runBtn.disabled = false;
  }
}

function runCurrent() {
  if (!editor) return;
  const sel = getSelectionText(editor);
  runSQL(sel || getEditorText(editor));
}

// ── history ──────────────────────────────────────────────
function pushHistory(entry) {
  setHistory([entry, ...getHistory()]);
}

function timeAgo(ts) {
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(ts).toLocaleDateString();
}

function openHistory(anchor) {
  const hist = getHistory();
  const pop = el('div', { class: 'popover' },
    el('div', { class: 'popover-head' },
      'Query history',
      hist.length ? el('button', {
        class: 'btn btn-ghost', style: 'font-size:11px; padding:2px 6px',
        onclick: () => { setHistory([]); closeFloating(); },
      }, 'Clear') : null),
    el('div', { class: 'popover-scroll' },
      hist.length
        ? hist.slice(0, 50).map((h) => el('button', {
          class: 'hist-item',
          onclick: () => {
            closeFloating();
            addTab(null, h.sql);
            renderTabbar();
          },
          title: 'Open in a new tab',
        },
        el('div', { class: 'hist-sql' }, h.sql.replace(/\s+/g, ' ').slice(0, 120)),
        el('div', { class: 'hist-meta' },
          el('span', {}, timeAgo(h.ts)),
          h.ok
            ? el('span', {}, `${h.rows.toLocaleString('en-US')} rows · ${h.ms} ms`)
            : el('span', { class: 'err' }, 'error')),
        ))
        : el('div', { class: 'hist-empty' }, 'No queries yet — run something!')),
  );
  showFloating(pop, anchor, { alignRight: true });
}

// ── connection button ────────────────────────────────────
let engineReady = false;
let engineVersion = '';

function renderConnButton() {
  const btn = document.getElementById('connection-btn');
  const dot = document.getElementById('conn-dot');
  const name = document.getElementById('conn-name');
  const kind = document.getElementById('conn-kind');
  if (engineReady) {
    btn.classList.remove('conn-empty');
    dot.classList.remove('conn-dot-off');
    name.textContent = 'local';
    kind.textContent = `duckdb ${engineVersion}`.trim();
  } else {
    btn.classList.add('conn-empty');
    dot.classList.add('conn-dot-off');
    name.textContent = 'Starting engine…';
    kind.textContent = '';
  }
}

function openConnMenu(anchor) {
  menu([
    { label: 'Attach remote database…', icon: icons.db, action: openConnectDialog },
    'sep',
    { label: 'Appearance…', icon: icons.table, action: openAppearanceDialog },
  ], anchor);
}

// ── help ─────────────────────────────────────────────────
function openHelpDialog() {
  const mod = isMac ? '⌘' : 'Ctrl';
  const kbd = (t) => el('span', { class: 'kbd-inline' }, t);
  const row = (keys, text) => el('div', { class: 'help-row' },
    el('span', { class: 'help-keys' }, ...keys.map(kbd)), el('span', {}, text));
  const section = (t) => el('div', { class: 'help-section' }, t);
  dialog({
    title: 'Help & shortcuts',
    fields: [
      section('Shortcuts'),
      row([mod, '↵'], 'Run the script — with text selected, only the selection runs'),
      row([mod, 'S'], 'Save the current tab'),
      row(['Ctrl', 'Space'], 'Trigger autocomplete'),
      section('Tips'),
      row(['2× click'], 'Double-click a tab to rename it'),
      row(['2× click'], 'Double-click a table or file in the sidebar to preview 100 rows'),
      row(['click'], 'Click a source or table to browse its columns'),
      row(['drop'], 'Drop CSV / JSON / Parquet files anywhere to import them'),
      section('Persistence'),
      el('p', { class: 'dialog-body', style: 'font-size:13px' },
        'Uploaded and pasted files are stored in your browser (OPFS) and re-imported on reload. Tables created purely with SQL live in memory only and vanish on reload — export them or import as a file to keep them. History keeps the last 200 runs.'),
      section('Connections'),
      el('p', { class: 'dialog-body', style: 'font-size:13px' },
        'You can query remote CSV / JSON / Parquet URLs and attach read-only DuckDB databases over HTTP(S). Direct Postgres / MySQL connections are not possible from a browser (no raw TCP) — that needs a small HTTP proxy.'),
    ],
    actions: [{ label: 'Got it', primary: true }],
  });
}

// ── results panel resize ─────────────────────────────────
function initResizer() {
  const resizer = document.getElementById('results-resizer');
  const results = document.getElementById('results');
  resizer.addEventListener('mousedown', (e) => {
    e.preventDefault();
    resizer.classList.add('dragging');
    const startY = e.clientY;
    const startH = results.getBoundingClientRect().height;
    const onMove = (ev) => {
      const h = Math.min(window.innerHeight - 220, Math.max(120, startH + (startY - ev.clientY)));
      results.style.height = `${h}px`;
    };
    const onUp = () => {
      resizer.classList.remove('dragging');
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  });
}

// ── drag & drop ──────────────────────────────────────────
function initDropZone() {
  const overlay = document.getElementById('drop-overlay');
  let depth = 0;
  window.addEventListener('dragenter', (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    depth++;
    overlay.hidden = false;
  });
  window.addEventListener('dragleave', () => {
    depth = Math.max(0, depth - 1);
    if (!depth) overlay.hidden = true;
  });
  window.addEventListener('dragover', (e) => e.preventDefault());
  window.addEventListener('drop', async (e) => {
    e.preventDefault();
    depth = 0;
    overlay.hidden = true;
    const files = [...(e.dataTransfer?.files || [])];
    if (files.length) addFiles(files);
  });
}

// ── format ───────────────────────────────────────────────
function formatCurrent() {
  if (!editor) return;
  try {
    const formatted = format(getEditorText(editor), {
      language: 'postgresql', keywordCase: 'upper', linesBetweenQueries: 2,
    });
    setEditorText(editor, formatted);
  } catch (e) {
    toast(`Cannot format: ${e.message}`, 'error');
  }
}

// ── boot ─────────────────────────────────────────────────
async function boot() {
  applyAppearance();
  if (!isMac) {
    document.getElementById('run-kbd').textContent = 'Ctrl↵';
    for (const b of document.querySelectorAll('[data-tip]')) {
      b.dataset.tip = b.dataset.tip.replace('⌘', 'Ctrl+');
    }
  }
  renderConnButton();
  renderSidebar();
  renderResults();
  initResizer();
  initDropZone();

  // tabs
  const stored = getTabs();
  if (stored?.list?.length) {
    tabs = stored.list;
    activeTabId = stored.list.some((t) => t.id === stored.activeId) ? stored.activeId : stored.list[0].id;
  } else {
    tabs = [{ id: crypto.randomUUID(), name: 'untitled.sql', content: '', saved: '' }];
    activeTabId = tabs[0].id;
  }

  editor = createEditor(document.getElementById('editor-host'), {
    doc: activeTab().content,
    onChange: onEditorChange,
    onRun: runCurrent,
  });
  renderTabbar();

  // global shortcuts
  document.addEventListener('keydown', (e) => {
    const mod = isMac ? e.metaKey : e.ctrlKey;
    if (mod && e.key === 'Enter') { e.preventDefault(); runCurrent(); }
    if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); saveActiveTab(); }
  });

  // top bar
  document.getElementById('run-btn').addEventListener('click', runCurrent);
  document.getElementById('save-btn').addEventListener('click', saveActiveTab);
  document.getElementById('format-btn').addEventListener('click', formatCurrent);
  document.getElementById('history-btn').addEventListener('click', (e) => openHistory(e.currentTarget));
  document.getElementById('connection-btn').addEventListener('click', (e) => openConnMenu(e.currentTarget));
  document.getElementById('help-btn').addEventListener('click', openHelpDialog);

  initSources({
    onSchemaChange: refreshSchema,
    onPreview: (qualified) => runSQL(`SELECT * FROM ${qualified} LIMIT 100`),
    onSampleLoaded: (query) => {
      const tab = activeTab();
      if (tab && !getEditorText(editor).trim()) {
        tab.name = 'revenue.sql';
        suppressChange = true;
        setEditorText(editor, query);
        suppressChange = false;
        tab.content = query;
        tab.saved = query;
        persistTabs();
        renderTabbar();
      } else {
        addTab('revenue.sql', query);
        const t = activeTab();
        t.saved = query;
        persistTabs();
        renderTabbar();
      }
    },
  });

  // engine
  try {
    await initDB();
    engineVersion = (await duckdbVersion()).replace(/^v/, '');
    engineReady = true;
    renderConnButton();
    for (const id of ['run-btn', 'save-btn', 'format-btn', 'history-btn']) {
      document.getElementById(id).disabled = false;
    }
  } catch (e) {
    toast(`Engine failed to start: ${e.message}`, 'error', 10000);
    console.error(e);
  }

  // Restore persisted sources and refresh the sidebar/autocomplete. Keep this
  // separate from engine init so a schema-refresh failure is not reported as an
  // engine-startup failure.
  if (engineReady) {
    try {
      await restoreSources();
      await refreshSchema();
    } catch (e) {
      toast(`Could not load sources: ${e.message}`, 'error', 10000);
      console.error(e);
    }
  }
}

boot();
