# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```sh
npm run dev            # Vite dev server
npm run build          # production build → dist/
npm test               # Vitest run (jsdom), one-shot
npm run coverage       # tests + coverage; FAILS the run if any of
                       # lines/statements/functions/branches drops below 80%
npx vitest run tests/db.test.js          # run a single test file
npx vitest run -t "splitStatements"      # run tests matching a name
npx vitest tests/db.test.js              # watch a single file
```

There is no linter configured — match surrounding style by hand.

## Architecture

Mallard Pad is a **fully client-side** SQL sandbox: no backend, no server code.
The SQL engine is DuckDB-WASM running in a Web Worker. Everything is vanilla ES
modules + Vite; the UI is built with a tiny `el()` DOM helper (`ui.js`), not a
framework.

Module boundaries (`src/`):
- `main.js` — app bootstrap and the orchestration layer: editor tabs, the run
  loop, history, keyboard shortcuts, appearance theming. Wires the other
  modules together via hook callbacks (`onSchemaChange`, `onPreview`, …).
- `db.js` — the **only** module that talks to DuckDB-WASM. Init, single-statement
  execution, Arrow→JS row conversion, schema introspection, file/URL/attach.
- `sql-utils.js` — pure string helpers (`quoteIdent`, `quoteString`,
  `splitStatements`, format readers). No DuckDB dependency, unit-tested alone.
- `sources.js` — source lifecycle (upload/paste/URL/attach/sample) + sidebar.
- `opfs.js` — Origin Private File System persistence for imported file bytes.
- `store.js` — all `localStorage` state (tabs, history, sources metadata, settings).
- `editor.js` — CodeMirror 6 setup + schema-aware autocomplete.
- `results.js` — result tabs, table rendering, CSV export.
- `ui.js` — `el()`, dialogs, menus, toasts, icons.

### Two-tier data durability (important)
- **File-backed sources** (uploaded/pasted/remote-URL): raw bytes live in OPFS
  and are the durable copy. On boot, `restoreSources()` re-imports each one into
  the in-memory DuckDB via `importBuffer`/`importURL`. `store.js` keeps only
  *metadata* about these sources, not the data.
- **Ad-hoc SQL tables** (`CREATE TABLE …`): materialized in the in-memory
  DuckDB only. They do **not** survive reload. If you add a feature that should
  persist data, it must go through the file/OPFS path.

### DuckDB worker & buffer transfer gotcha
`db.registerFileBuffer` **transfers** the ArrayBuffer to the worker, neutering
it on the main thread. Always hand it a copy (`buf.slice(0)`) if the caller
still needs the bytes — see `addFiles` in `sources.js`, which passes a copy to
`importBuffer` and the original to OPFS.

### Row conversion
`db.js` converts Arrow columns to plain JS per-type (`converterFor`): decimals
are unscaled 128-bit ints that need the scale applied; timestamps/dates come as
epoch numbers; bigints outside the safe-integer range become strings. When
touching result formatting, this is where types are normalized.

### Run loop semantics
`runSQL` (main.js) splits a script with `splitStatements` (a hand-rolled
tokenizer that respects strings, quoted idents, and comments — not a naive
`;` split), runs each statement, and builds one result tab per result set.
Statements returning a single `Count` column are treated as "rows affected"
rather than a result set (`isBareCount`). After every run it calls
`refreshSchema()` to update the sidebar and editor autocomplete.

## Testing conventions

- Environment is **jsdom**. `tests/setup.js` shims the layout APIs CodeMirror
  probes (`getBoundingClientRect`, `ResizeObserver`, `matchMedia`) and provides
  an in-memory `localStorage`. Add new global shims there.
- DuckDB-WASM is mocked **at the module boundary**: `db.test.js` mocks
  `@duckdb/duckdb-wasm` directly; higher-level suites (`sources.test.js`,
  `main.test.js`) mock `../src/db.js` with `vi.hoisted` fakes. Everything above
  `db.js` is exercised against the real DOM.
- Coverage thresholds (80% on every metric) are enforced in `vitest.config.js`;
  a new module without tests can fail the whole `coverage` run.

## Persistence keys

`store.js` namespaces localStorage under `mallard.v1.` and runs a one-time
migration from the legacy `quartz.v1.` prefix (the project's former name). Keep
that migration intact when changing storage; bump the prefix version if you
make a breaking change to a stored shape.
