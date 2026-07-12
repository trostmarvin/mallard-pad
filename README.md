# 🦆 Mallard Pad

A fully in-browser SQL scratch pad — named after the mallard, because the engine
underneath is a duck ([DuckDB-WASM](https://duckdb.org/docs/api/wasm/overview)).
No backend: the query engine runs in a Web Worker, imported files persist in the
browser's Origin Private File System (OPFS), and editor tabs / query history live
in localStorage.

<p align="center">
  <img width="1255" alt="Mallard Pad — SQL editor, schema sidebar, and results panel" src="https://github.com/user-attachments/assets/ed1c0aca-26a5-41d8-8056-712f7c004978" />
</p>
<p align="center">
  <img width="1255" alt="Sources sidebar — upload files, paste, remote URLs, or the sample dataset" src="https://github.com/user-attachments/assets/40fcc115-660e-429a-a1dd-33d4db0cc53f" />
</p>
<p align="center">
  <img width="1255" alt="Re-Run old queries." src="https://github.com/user-attachments/assets/1777c99d-ec77-42df-a083-7f15cf79c40c" />
</p>

Good for:

- **Exploratory data analysis** on smaller datasets — drop in a CSV / JSON /
  Parquet file and start slicing it with SQL, no database to set up.
- **Learning and practising SQL** — a zero-install scratch pad with a sample
  dataset, schema-aware autocomplete, and instant results.
- **Quick, throwaway queries** — prototype a query, export the result, close the
  tab.

Everything ships as static files — you can drop the built `dist/` on any static
host and it just works. There's nothing to deploy, nothing to keep running, and
your data never leaves the browser.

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

## What's supported

Everything below works in the hosted **static build** unless the note says
otherwise — the browser does all the work.

| Capability                                    | Status | Notes |
| --------------------------------------------- | :----: | ----- |
| Upload CSV / TSV / JSON / JSONL / Parquet     |   ✅   | Button or drag & drop anywhere; persisted in OPFS |
| Paste CSV / JSON as text                      |   ✅   | Becomes a table |
| Remote CSV / JSON / Parquet by URL            |   ✅   | Fetched by the browser — no backend needed; the remote server must send CORS headers (Parquet also needs range-request support) |
| Attach a read-only remote DuckDB over HTTP(S) |   ✅   | Read-only; same CORS requirement |
| Sample dataset + example query                |   ✅   | `customers`, `orders`, `products` + `revenue.sql` |
| Multi-tab editor, autocomplete, format, history |   ✅ | See [Features](#features) |
| CSV export of results                         |   ✅   | Per result set |
| Persist file-backed tables across reloads     |   ✅   | Raw bytes stored in OPFS, re-imported on boot |
| Persist SQL-only tables (`CREATE TABLE …`)    |   ❌   | In-memory only; export or re-import as a file to keep |
| Direct Postgres / MySQL connection            |   ❌   | Impossible from a browser — no raw TCP sockets ([why](#why-no-direct-postgresmysql-connection)); planned for local mode |
| Writing back to an attached remote database   |   ❌   | Attachments are read-only |

## Run

```sh
npm install
npm run dev       # dev server
npm run build     # production build into dist/
npm run preview   # serve the production build locally
npm test          # unit/integration tests (Vitest + jsdom)
npm run coverage  # tests with coverage; fails below 80% on any metric
```

## Roadmap

The plan is a **dual-mode** app from a single codebase:

- **Static build** (`npm run build`) — the current default. Pure client-side,
  hostable anywhere, no server. Cannot open direct connections to a database
  server (browsers have no raw TCP), so it stays limited to files, HTTP(S) URLs
  (subject to the remote server's CORS policy), and attached read-only DuckDB.
- **Local mode** (`npm run dev`, or a future `npm start`) — when the app is run
  locally it can also start a small **TCP proxy** alongside the dev server. The
  browser talks to the proxy over HTTP/WebSocket, and the proxy speaks the
  native Postgres/MySQL wire protocol to your database — enabling **direct
  connections to live Postgres/MySQL** that the static build cannot offer. The
  same proxy can fetch remote files server-side, sidestepping CORS.

Planned work:

- [ ] Local TCP proxy for direct Postgres connections (dev mode)
- [ ] Extend the proxy to MySQL
- [ ] Connection manager UI that hides proxy-backed connections in the static build
- [ ] Server-side fetch of remote files via the proxy (bypass CORS)
- [ ] Save / export a table back to a file (make SQL-only tables durable)
- [ ] Query results pagination for large result sets

## Why no direct Postgres/MySQL connection?

Browsers cannot open raw TCP sockets, so a fully in-browser app cannot speak
the Postgres/MySQL wire protocols. Options that work in the static build today:
remote CSV/JSON/Parquet over HTTP(S) and attaching a read-only DuckDB file over
HTTP(S).

Live Postgres/MySQL requires a small proxy that translates HTTP/WebSocket to the
native wire protocol. Because that proxy has to be a real process, it can only
exist when the app is **run locally** — hence the dual-mode plan in the
[Roadmap](#roadmap). The hosted static build will never offer direct database
connections; the locally-run app will.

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

`tests/` holds a [Vitest](https://vitest.dev) suite running under jsdom
(CodeMirror included — see `tests/setup.js` for the layout-API shims it needs).
DuckDB-WASM is mocked at the module boundary (`src/db.js`); everything above it
— sources, tabs, run-loop, results, dialogs — is exercised against the real DOM.

```sh
npm test                       # run the whole suite once
npm test -- --watch            # re-run on change
npm test -- tests/db.test.js   # run a single file
npm run coverage               # run with a coverage report
```

Each `src/*.js` module has a matching `tests/*.test.js`.

### Coverage

Coverage is measured with the V8 provider and reported by `npm run coverage`
(text summary in the terminal plus an HTML report under `coverage/`).
`vitest.config.js` enforces a minimum of **80%** on statements, branches,
functions, and lines — the `coverage` command exits non-zero if any metric
falls below that, so CI fails on a regression. Run it locally to see the current
per-file breakdown.
