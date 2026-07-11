// DuckDB-WASM engine: init, query execution, schema introspection, file imports.
import * as duckdb from '@duckdb/duckdb-wasm';
import duckdbWasm from '@duckdb/duckdb-wasm/dist/duckdb-mvp.wasm?url';
import mvpWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-mvp.worker.js?url';
import duckdbWasmEh from '@duckdb/duckdb-wasm/dist/duckdb-eh.wasm?url';
import ehWorker from '@duckdb/duckdb-wasm/dist/duckdb-browser-eh.worker.js?url';
import { quoteIdent, quoteString, readerFor } from './sql-utils.js';

let db = null;
let conn = null;

export async function initDB() {
  const bundle = await duckdb.selectBundle({
    mvp: { mainModule: duckdbWasm, mainWorker: mvpWorker },
    eh: { mainModule: duckdbWasmEh, mainWorker: ehWorker },
  });
  const worker = new Worker(bundle.mainWorker);
  db = new duckdb.AsyncDuckDB(new duckdb.ConsoleLogger(duckdb.LogLevel.WARNING), worker);
  await db.instantiate(bundle.mainModule, bundle.pthreadWorker);
  conn = await db.connect();
  return db;
}

function jsValue(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === 'bigint') {
    return v >= Number.MIN_SAFE_INTEGER && v <= Number.MAX_SAFE_INTEGER ? Number(v) : v.toString();
  }
  if (v instanceof Date) return v.toISOString().replace('T', ' ').replace(/\.000Z$/, '').replace('Z', '');
  if (v instanceof Uint8Array) return `\\x${Array.from(v.slice(0, 24), (b) => b.toString(16).padStart(2, '0')).join('')}${v.length > 24 ? '…' : ''}`;
  if (typeof v === 'object') {
    // Arrow structs/lists come back as vectors or row objects
    try { return JSON.stringify(v, (_, x) => (typeof x === 'bigint' ? x.toString() : x)); }
    catch { return String(v); }
  }
  return v;
}

const NUMERIC_TYPES = /^(int|uint|float|double|decimal|hugeint|bigint|smallint|tinyint)/i;

function pad(n, w = 2) { return String(n).padStart(w, '0'); }

function fmtTimestamp(ms) {
  const d = new Date(ms);
  const time = `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${time}`;
}

// Scale a raw timestamp value (bigint or number, in `unit`) to epoch ms.
// Arrow TimeUnit: 0=SECOND, 1=MILLISECOND, 2=MICROSECOND, 3=NANOSECOND.
// DuckDB's default TIMESTAMP is MICROSECOND, so that's the fallback.
function timestampToMs(v, unit) {
  const b = typeof v === 'bigint' ? v : BigInt(Math.trunc(Number(v)));
  switch (unit) {
    case 0: return Number(b * 1000n);       // SECOND
    case 1: return Number(b);               // MILLISECOND
    case 3: return Number(b / 1_000_000n);  // NANOSECOND (sub-ms truncated)
    case 2:                                 // MICROSECOND
    default: return Number(b / 1000n);      // sub-ms truncated
  }
}

// Scale a raw date value (bigint or number, in `unit`) to epoch ms.
// Arrow DateUnit: 0=DAY, 1=MILLISECOND. DuckDB's DATE is a DAY count.
function dateToMs(v, unit) {
  const b = typeof v === 'bigint' ? v : BigInt(Math.trunc(Number(v)));
  return unit === 1 ? Number(b) : Number(b * 86_400_000n); // MILLISECOND : DAY
}

// Decimal values arrive as unscaled 128-bit integers — apply the type's scale.
function decimalConverter(scale) {
  return (v) => {
    if (v === null || v === undefined) return null;
    const unscaled = BigInt(v.toString());
    if (scale === 0) return jsValue(unscaled);
    // Exact string math for ALL scale>0 values: consistent string type and
    // full scale preserved (trailing zeros kept, no float precision loss).
    const s = unscaled.toString();
    const neg = s.startsWith('-');
    const digits = (neg ? s.slice(1) : s).padStart(scale + 1, '0');
    return `${neg ? '-' : ''}${digits.slice(0, -scale)}.${digits.slice(-scale)}`;
  };
}

function converterFor(type) {
  const t = String(type).toLowerCase();
  if (t.startsWith('decimal')) return decimalConverter(type.scale ?? 0);
  // `type` may be an Arrow type object (carrying `.unit`) or a lowercased
  // string at some call sites — read the unit off the object, else default.
  const unit = typeof type === 'object' && type !== null ? type.unit : undefined;
  if (t.startsWith('timestamp')) return (v) => (v == null ? null : fmtTimestamp(timestampToMs(v, unit)));
  if (t.startsWith('date')) return (v) => (v == null ? null : fmtTimestamp(dateToMs(v, unit)).slice(0, 10));
  return jsValue;
}

// Run a single statement; returns {columns, columnTypes, rows, rowCount, elapsedMs}
export async function runStatement(sql) {
  const t0 = performance.now();
  const table = await conn.query(sql);
  const elapsedMs = performance.now() - t0;
  const columns = table.schema.fields.map((f) => f.name);
  const columnTypes = table.schema.fields.map((f) => String(f.type).toLowerCase());
  const numeric = columnTypes.map((t) => NUMERIC_TYPES.test(t));
  const converters = table.schema.fields.map((f) => converterFor(f.type));
  const rows = [];
  for (const batch of table.batches) {
    for (let r = 0; r < batch.numRows; r++) {
      const row = new Array(columns.length);
      for (let c = 0; c < columns.length; c++) {
        row[c] = converters[c](batch.getChildAt(c)?.get(r));
      }
      rows.push(row);
    }
  }
  return { columns, columnTypes, numeric, rows, rowCount: rows.length, elapsedMs };
}

// Introspect all attached catalogs. Returns
// [{database, tables: [{name, schema, fullName, columns: [{name, type}]}]}]
export async function getCatalog() {
  const res = await conn.query(`
    SELECT database_name, schema_name, table_name, column_name, data_type
    FROM duckdb_columns()
    WHERE database_name NOT IN ('system', 'temp')
      AND schema_name NOT IN ('information_schema', 'pg_catalog')
    ORDER BY database_name, schema_name, table_name, column_index
  `);
  const dbs = new Map();
  for (const row of res.toArray()) {
    const d = row.database_name;
    const key = `${row.schema_name}.${row.table_name}`;
    if (!dbs.has(d)) dbs.set(d, new Map());
    const tables = dbs.get(d);
    if (!tables.has(key)) {
      tables.set(key, {
        name: row.table_name,
        schema: row.schema_name,
        fullName: row.schema_name === 'main' ? row.table_name : key,
        columns: [],
      });
    }
    tables.get(key).columns.push({ name: row.column_name, type: row.data_type });
  }
  return Array.from(dbs, ([database, tables]) => ({ database, tables: Array.from(tables.values()) }));
}

// Register a raw file buffer and materialize it as a table.
export async function importBuffer(fileName, buffer, kind, tableName) {
  await db.registerFileBuffer(fileName, new Uint8Array(buffer));
  const reader = readerFor(kind);
  if (!reader) throw new Error(`Unsupported file type: ${fileName}`);
  await conn.query(`CREATE OR REPLACE TABLE ${quoteIdent(tableName)} AS SELECT * FROM ${reader(fileName)}`);
}

export async function dropTable(tableName) {
  await conn.query(`DROP TABLE IF EXISTS ${quoteIdent(tableName)}`);
}

export async function dropFile(fileName) {
  try { await db.dropFile(fileName); } catch { /* not registered */ }
}

// Create a view over a remote HTTP(S) file (parquet/csv/json).
export async function importURL(url, kind, tableName) {
  const reader = readerFor(kind);
  if (!reader) throw new Error(`Cannot infer format of ${url} — expected .csv, .json or .parquet`);
  await conn.query(`CREATE OR REPLACE VIEW ${quoteIdent(tableName)} AS SELECT * FROM ${reader(url)}`);
}

export async function dropView(name) {
  await conn.query(`DROP VIEW IF EXISTS ${quoteIdent(name)}`);
}

export async function attachRemoteDuckDB(url, alias) {
  await conn.query(`ATTACH ${quoteString(url)} AS ${quoteIdent(alias)} (READ_ONLY)`);
}

export async function detachDatabase(alias) {
  await conn.query(`DETACH ${quoteIdent(alias)}`);
}

export function duckdbVersion() {
  return db ? db.getVersion() : Promise.resolve('');
}
