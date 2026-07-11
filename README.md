# Mallard Pad

A fully in-browser SQL sandbox for training and testing queries — named after
the mallard, because the engine underneath is a duck
([DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview)). No backend: the
query engine runs in a Web Worker, imported files persist in the browser's
Origin Private File System (OPFS), and editor tabs / query history live in
localStorage.

Design: "SQL sandbox wireframe" Claude Design project (Nocturne design system).

## Run

```sh
npm install
npm run dev       # dev server
npm run build     # production build into dist/
npm test          # unit/integration tests (Vitest + jsdom)
npm run coverage  # tests with coverage; fails below 80% on any metric
```

## Features

- **Sources**
  - Upload CSV / TSV / JSON / JSONL / Parquet files (button or drag & drop
    anywhere). Files are stored in OPFS and re-imported automatically on reload.
  - Paste CSV/JSON as text → becomes a table.
  - Add remote CSV/JSON/Parquet by URL (Parquet is fetched lazily via range
    requests; the server must send CORS headers).
  - Attach a read-only remote DuckDB database over HTTP(S).
  - Load a deterministic sample dataset (`customers`, `orders`, `products`)
    with a ready-made `revenue.sql` example query.
- **Editor** — CodeMirror 6, SQL syntax highlighting, schema-aware
  autocomplete, multiple tabs (double-click to rename), autosave, ⌘S to save,
  Format (sql-formatter), run selection or whole script with ⌘↵.
- **Results** — multi-statement scripts produce one result tab per result set,
  row count + elapsed time, CSV export, resizable panel.
- **History** — last 200 runs, click to reopen in a new tab.
- **Appearance** — accent theme (blurple / teal / amber / rose) and editor
  glow, under the connection menu.

## Why no direct Postgres/MySQL connection?

Browsers cannot open raw TCP sockets, so a fully in-browser app cannot speak
the Postgres/MySQL wire protocols. Options that do work today: remote
CSV/JSON/Parquet over HTTP(S) and attaching a read-only DuckDB file over
HTTP(S). Live Postgres would require a small HTTP proxy (not built yet).

## Architecture

```
src/
  main.js        app bootstrap, tabs, run loop, history, shortcuts
  db.js          DuckDB-WASM init, statement splitting, Arrow → JS conversion
  sources.js     file/URL/attach source management + sidebar rendering
  opfs.js        OPFS persistence for imported files
  store.js       localStorage state (tabs, history, sources metadata, settings)
  editor.js      CodeMirror 6 setup + schema-aware autocomplete
  results.js     results tabs, table rendering, CSV export
  ui.js          dialogs, menus, toasts, DOM helpers
  sample-data.js sample dataset SQL
```

Notes:
- Tables created from files are materialized in the in-memory DuckDB; the raw
  file bytes in OPFS are the durable copy and are re-imported on boot.
- Tables created purely via SQL (e.g. `CREATE TABLE`) live in memory only and
  do not survive a reload — import data as a file if you want it to persist.
- `registerFileBuffer` transfers the buffer to the DuckDB worker; always hand
  it a copy if you still need the bytes (see `sources.js`).

## Tests

`tests/` holds a Vitest suite running under jsdom (CodeMirror included — see
`tests/setup.js` for the layout-API shims it needs). DuckDB-WASM is mocked at
the module boundary (`src/db.js`); everything above it — sources, tabs,
run-loop, results, dialogs — is exercised against the real DOM. Coverage
thresholds (80% statements/branches/functions/lines) are enforced via
`vitest.config.js`; the suite currently sits at ~91/82/91/94.
