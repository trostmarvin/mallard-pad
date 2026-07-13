// Results panel: tabbed result sets, virtual-ish rendering (capped), CSV export.
import { el, svgIcon, icons, toast } from './ui.js';

const MAX_RENDER_ROWS = 2000;

let results = [];        // [{label, columns, numeric, rows, rowCount, elapsedMs}]
let activeIdx = 0;
let errorText = null;
let statusText = null;   // e.g. "2 statements OK · no rows returned"

const root = () => document.getElementById('results');

export function showResults(list, { status = null } = {}) {
  results = list;
  activeIdx = 0;
  errorText = null;
  statusText = status;
  render();
}

export function showError(message) {
  errorText = message;
  results = [];
  statusText = null;
  render();
}

export function clearResults() {
  results = [];
  errorText = null;
  statusText = null;
  render();
}

function fmtMs(ms) {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(2)} s`;
}

function fmtCell(v) {
  if (v === null) return null;
  if (typeof v === 'number' && !Number.isInteger(v)) {
    return Math.abs(v) >= 1e15 ? String(v) : v.toLocaleString('en-US', { maximumFractionDigits: 6 });
  }
  return String(v);
}

export function render() {
  const r = root();
  r.replaceChildren();

  if (errorText) {
    r.append(
      el('div', { class: 'results-bar results-bar-empty' },
        el('span', { class: 'results-bar-title' }, 'Results')),
      el('div', { class: 'results-scroll' },
        el('div', { class: 'result-error' }, errorText)),
    );
    return;
  }

  if (!results.length) {
    r.append(
      el('div', { class: 'results-bar results-bar-empty' },
        el('span', { class: 'results-bar-title' }, 'Results'),
        statusText ? el('span', { class: 'results-stat', style: 'margin-left:auto' }, statusText) : null),
      el('div', { class: 'results-empty' },
        el('div', { class: 'results-empty-inner' },
          el('div', { class: 'results-empty-icon' }, svgIcon(icons.table, { size: 22, stroke: 1.5 })),
          el('div', { class: 'results-empty-title' }, statusText ? 'Statements executed' : 'Results will appear here'),
          el('div', { class: 'results-empty-sub', html: statusText ? '' : 'Write a query and press <span class="kbd-inline">⌘↵</span> to run it.' },
            statusText || ''),
        )),
    );
    return;
  }

  const active = results[activeIdx];
  const bar = el('div', { class: 'results-bar' });
  results.forEach((res, i) => {
    bar.append(el('button', {
      class: `rtab ${i === activeIdx ? 'active' : ''}`,
      onclick: () => { activeIdx = i; render(); },
    },
    res.label,
    i !== activeIdx ? el('span', { class: 'rtab-badge' }, String(res.rowCount)) : null,
    ));
  });

  const meta = el('div', { class: 'results-meta' },
    el('span', { class: 'results-stat' }, `${active.rowCount.toLocaleString('en-US')} row${active.rowCount === 1 ? '' : 's'}`),
    el('span', { class: 'results-meta-dot' }),
    el('span', { class: 'results-stat' }, fmtMs(active.elapsedMs)),
    el('button', { class: 'btn btn-ghost', style: 'font-size:12px', onclick: () => exportCSV(active) },
      svgIcon(icons.export, { size: 14 }), 'Export'),
  );
  bar.append(meta);
  r.append(bar);

  const scroll = el('div', { class: 'results-scroll' });
  const table = el('table', { class: 'table' });
  const thead = el('thead', {}, el('tr', {},
    ...active.columns.map((c, i) => el('th', {
      style: `${i === 0 ? 'padding-left:16px;' : ''}${active.numeric[i] ? 'text-align:right;' : ''}${i === active.columns.length - 1 ? 'padding-right:16px;' : ''}`,
    }, c)),
  ));
  const tbody = el('tbody');
  const shown = Math.min(active.rows.length, MAX_RENDER_ROWS);
  for (let i = 0; i < shown; i++) {
    const tr = document.createElement('tr');
    active.rows[i].forEach((v, c) => {
      const td = document.createElement('td');
      const txt = fmtCell(v);
      if (txt === null) { td.textContent = 'NULL'; td.className = 'cell-null'; }
      else {
        td.textContent = txt;
        if (active.numeric[c]) td.className = 'cell-num';
      }
      if (c === 0) td.style.paddingLeft = '16px';
      if (c === active.columns.length - 1) td.style.paddingRight = '16px';
      tr.append(td);
    });
    tbody.append(tr);
  }
  table.append(thead, tbody);
  scroll.append(table);
  if (active.rows.length > MAX_RENDER_ROWS) {
    scroll.append(el('div', { class: 'result-note' },
      `Showing first ${MAX_RENDER_ROWS.toLocaleString('en-US')} of ${active.rowCount.toLocaleString('en-US')} rows — Export downloads all of them.`));
  }
  r.append(scroll);
}

function csvEscape(v) {
  if (v === null) return '';
  const s = String(v);
  return /[",\n\r]/.test(s) ? '"' + s.replaceAll('"', '""') + '"' : s;
}

function exportCSV(res) {
  const lines = [res.columns.map(csvEscape).join(',')];
  for (const row of res.rows) lines.push(row.map(csvEscape).join(','));
  // Lead with a UTF-8 BOM and use CRLF so Excel opens non-ASCII data correctly
  // (RFC 4180 line endings).
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  const url = URL.createObjectURL(blob);
  a.href = url;
  a.download = `${res.label.toLowerCase().replaceAll(' ', '-')}.csv`;
  a.click();
  // Revoke on the next tick so the browser has time to start the download before
  // the blob URL is invalidated; revoking synchronously can fail in some cases.
  setTimeout(() => URL.revokeObjectURL(url), 0);
  toast(`Exported ${res.rowCount.toLocaleString('en-US')} rows`, 'ok');
}
