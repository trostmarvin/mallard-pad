// Pure SQL string helpers — no DuckDB dependency, unit-testable in isolation.

export function quoteIdent(name) {
  return '"' + String(name).replaceAll('"', '""') + '"';
}

export function quoteString(s) {
  return "'" + String(s).replaceAll("'", "''") + "'";
}

// Split a script into statements, respecting strings, quoted idents and comments.
export function splitStatements(sql) {
  const out = [];
  let cur = '';
  let i = 0;
  const n = sql.length;
  while (i < n) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === '-' && next === '-') {
      const end = sql.indexOf('\n', i);
      const j = end === -1 ? n : end;
      cur += sql.slice(i, j);
      i = j;
    } else if (c === '/' && next === '*') {
      const end = sql.indexOf('*/', i + 2);
      const j = end === -1 ? n : end + 2;
      cur += sql.slice(i, j);
      i = j;
    } else if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < n) {
        if (sql[j] === c) {
          if (sql[j + 1] === c) { j += 2; continue; }
          j += 1;
          break;
        }
        j += 1;
      }
      cur += sql.slice(i, j);
      i = j;
    } else if (c === ';') {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      i += 1;
    } else {
      cur += c;
      i += 1;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const READERS = {
  csv: (f) => `read_csv_auto(${quoteString(f)}, sample_size=-1)`,
  tsv: (f) => `read_csv_auto(${quoteString(f)}, sample_size=-1)`,
  txt: (f) => `read_csv_auto(${quoteString(f)}, sample_size=-1)`,
  json: (f) => `read_json_auto(${quoteString(f)})`,
  jsonl: (f) => `read_json_auto(${quoteString(f)})`,
  ndjson: (f) => `read_json_auto(${quoteString(f)})`,
  parquet: (f) => `read_parquet(${quoteString(f)})`,
};

export function readerFor(kind) {
  return READERS[kind] || null;
}

export function kindFromName(name) {
  const ext = name.split('.').pop().toLowerCase();
  return READERS[ext] ? ext : null;
}
