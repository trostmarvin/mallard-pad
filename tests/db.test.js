import { describe, it, expect, vi, beforeAll } from 'vitest';

const state = vi.hoisted(() => ({
  queries: [],
  registered: [],
  droppedFiles: [],
  queryImpl: async () => ({ schema: { fields: [] }, batches: [], toArray: () => [] }),
  dropFileImpl: async () => {},
}));

vi.mock('@duckdb/duckdb-wasm', () => {
  class AsyncDuckDB {
    constructor(logger, worker) { this.worker = worker; }
    async instantiate() {}
    async connect() {
      return { query: async (sql) => { state.queries.push(sql); return state.queryImpl(sql); } };
    }
    async registerFileBuffer(name, buf) { state.registered.push({ name, buf }); }
    async dropFile(name) { await state.dropFileImpl(name); state.droppedFiles.push(name); }
    getVersion() { return Promise.resolve('v9.9.9'); }
  }
  return {
    AsyncDuckDB,
    ConsoleLogger: class {},
    LogLevel: { WARNING: 2 },
    selectBundle: async (bundles) => bundles.eh,
  };
});

vi.stubGlobal('Worker', class { constructor(url) { this.url = url; } });

const db = await import('../src/db.js');

function fakeType(str, extra = {}) {
  return { toString: () => str, ...extra };
}

function fakeTable(fields, rows) {
  return {
    schema: { fields },
    batches: [{ numRows: rows.length, getChildAt: (c) => ({ get: (r) => rows[r][c] }) }],
    toArray: () => rows,
  };
}

describe('db', () => {
  it('duckdbVersion is empty before init', async () => {
    expect(await db.duckdbVersion()).toBe('');
  });

  describe('after init', () => {
    beforeAll(async () => { await db.initDB(); });

    it('reports the engine version', async () => {
      expect(await db.duckdbVersion()).toBe('v9.9.9');
    });

    it('runStatement converts arrow values per column type', async () => {
      state.queryImpl = async () => fakeTable(
        [
          { name: 'i', type: fakeType('Int32') },
          { name: 'big', type: fakeType('Int64') },
          { name: 'huge', type: fakeType('Int64') },
          { name: 'd', type: fakeType('Decimal128(10, 2)', { scale: 2 }) },
          { name: 'ts', type: fakeType('Timestamp<MICROSECOND>', { unit: 2 }) },
          { name: 'day', type: fakeType('Date32<DAY>', { unit: 0 }) },
          { name: 's', type: fakeType('Utf8') },
          { name: 'bin', type: fakeType('Binary') },
          { name: 'obj', type: fakeType('Struct') },
        ],
        [[
          7,
          123n,
          9223372036854775807n,
          { toString: () => '2526200' },
          // MICROSECOND count for the target instant (bigint, as Arrow emits).
          BigInt(Date.UTC(2025, 0, 21, 2, 0, 0)) * 1000n,
          // DAY count for the target date.
          Date.UTC(2025, 0, 21) / 86_400_000,
          'hi',
          new Uint8Array([0xde, 0xad]),
          { a: 1n },
        ],
        [null, null, null, null, null, null, null, null, null]],
      );
      const r = await db.runStatement('SELECT stuff');
      expect(r.columns).toEqual(['i', 'big', 'huge', 'd', 'ts', 'day', 's', 'bin', 'obj']);
      expect(r.numeric).toEqual([true, true, true, true, false, false, false, false, false]);
      expect(r.rowCount).toBe(2);
      const row = r.rows[0];
      expect(row[0]).toBe(7);
      expect(row[1]).toBe(123);
      expect(row[2]).toBe('9223372036854775807');
      expect(row[3]).toBe('25262.00');
      expect(row[4]).toBe('2025-01-21 02:00:00');
      expect(row[5]).toBe('2025-01-21');
      expect(row[6]).toBe('hi');
      expect(row[7]).toBe('\\xdead');
      expect(row[8]).toBe('{"a":"1"}');
      expect(r.rows[1]).toEqual([null, null, null, null, null, null, null, null, null]);
    });

    it('falls back to String when JSON.stringify throws for a circular object', async () => {
      const circular = { a: 1 };
      circular.self = circular;
      state.queryImpl = async () => fakeTable([{ name: 'obj', type: fakeType('Struct') }], [[circular]]);
      const r = await db.runStatement('SELECT obj');
      expect(r.rows[0][0]).toBe('[object Object]');
    });

    it('scales timestamps and dates by their arrow unit', async () => {
      const instant = Date.UTC(2025, 0, 21, 2, 0, 0);
      state.queryImpl = async () => fakeTable(
        [
          { name: 'sec', type: fakeType('Timestamp<SECOND>', { unit: 0 }) },
          { name: 'milli', type: fakeType('Timestamp<MILLISECOND>', { unit: 1 }) },
          { name: 'nano', type: fakeType('Timestamp<NANOSECOND>', { unit: 3 }) },
          { name: 'msday', type: fakeType('Date64<MILLISECOND>', { unit: 1 }) },
          { name: 'deflt', type: fakeType('Timestamp<MICROSECOND>') }, // no .unit → default µs
        ],
        [[
          BigInt(instant) / 1000n,       // SECOND count
          instant,                       // MILLISECOND count
          BigInt(instant) * 1_000_000n,  // NANOSECOND count
          instant,                       // Date as MILLISECOND count
          BigInt(instant) * 1000n,       // MICROSECOND count via default
        ]],
      );
      const r = await db.runStatement('SELECT times');
      expect(r.rows[0][0]).toBe('2025-01-21 02:00:00');
      expect(r.rows[0][1]).toBe('2025-01-21 02:00:00');
      expect(r.rows[0][2]).toBe('2025-01-21 02:00:00');
      expect(r.rows[0][3]).toBe('2025-01-21');
      expect(r.rows[0][4]).toBe('2025-01-21 02:00:00');
    });

    it('scales decimals via exact string math and handles scale 0', async () => {
      state.queryImpl = async () => fakeTable(
        [
          { name: 'huge', type: fakeType('Decimal128(38, 2)', { scale: 2 }) },
          { name: 'hugeNeg', type: fakeType('Decimal128(38, 2)', { scale: 2 }) },
          { name: 'whole', type: fakeType('Decimal128(10, 0)', { scale: 0 }) },
          { name: 'trailing', type: fakeType('Decimal128(10, 2)', { scale: 2 }) },
          { name: 'sub', type: fakeType('Decimal128(10, 2)', { scale: 2 }) },
          { name: 'smallNeg', type: fakeType('Decimal128(10, 2)', { scale: 2 }) },
        ],
        [[
          { toString: () => '12345678901234567890123' },
          { toString: () => '-12345678901234567890123' },
          { toString: () => '42' },
          { toString: () => '110' },   // 1.10 — trailing zero preserved
          { toString: () => '5' },     // 0.05 — magnitude < 1
          { toString: () => '-105' },  // -1.05 — negative small
        ]],
      );
      const r = await db.runStatement('SELECT decs');
      // scale>0 values are consistently exact strings with the full scale kept.
      expect(r.rows[0][0]).toBe('123456789012345678901.23');
      expect(r.rows[0][1]).toBe('-123456789012345678901.23');
      expect(r.rows[0][2]).toBe(42);
      expect(r.rows[0][3]).toBe('1.10');
      expect(r.rows[0][4]).toBe('0.05');
      expect(r.rows[0][5]).toBe('-1.05');
    });

    it('getCatalog groups columns into tables per database', async () => {
      state.queryImpl = async () => fakeTable([], [
        { database_name: 'memory', schema_name: 'main', table_name: 'orders', column_name: 'id', data_type: 'INTEGER' },
        { database_name: 'memory', schema_name: 'main', table_name: 'orders', column_name: 'total', data_type: 'DECIMAL(10,2)' },
        { database_name: 'memory', schema_name: 'analytics', table_name: 'events', column_name: 'ts', data_type: 'TIMESTAMP' },
        { database_name: 'remote', schema_name: 'main', table_name: 'users', column_name: 'id', data_type: 'BIGINT' },
      ]);
      const cat = await db.getCatalog();
      expect(cat).toHaveLength(2);
      const mem = cat.find((d) => d.database === 'memory');
      expect(mem.tables.map((t) => t.fullName)).toEqual(['orders', 'analytics.events']);
      expect(mem.tables[0].columns).toEqual([
        { name: 'id', type: 'INTEGER' },
        { name: 'total', type: 'DECIMAL(10,2)' },
      ]);
      expect(cat.find((d) => d.database === 'remote').tables[0].fullName).toBe('users');
    });

    it('importBuffer registers the buffer and creates a table', async () => {
      state.queries.length = 0;
      state.registered.length = 0;
      state.queryImpl = async () => fakeTable([], []);
      await db.importBuffer('f.csv', new ArrayBuffer(4), 'csv', 'my table');
      expect(state.registered[0].name).toBe('f.csv');
      expect(state.registered[0].buf).toBeInstanceOf(Uint8Array);
      expect(state.queries[0]).toBe('CREATE OR REPLACE TABLE "my table" AS SELECT * FROM read_csv_auto(\'f.csv\', sample_size=-1)');
    });

    it('importBuffer rejects unsupported kinds', async () => {
      await expect(db.importBuffer('f.xlsx', new ArrayBuffer(0), null, 't')).rejects.toThrow(/Unsupported file type/);
    });

    it('importURL creates a view and rejects unknown formats', async () => {
      state.queries.length = 0;
      await db.importURL('https://x.test/data.parquet', 'parquet', 'remote_data');
      expect(state.queries[0]).toBe('CREATE OR REPLACE VIEW "remote_data" AS SELECT * FROM read_parquet(\'https://x.test/data.parquet\')');
      await expect(db.importURL('https://x.test/data.bin', null, 't')).rejects.toThrow(/Cannot infer format/);
    });

    it('drops tables and views with quoted identifiers', async () => {
      state.queries.length = 0;
      await db.dropTable('we"ird');
      await db.dropView('v');
      expect(state.queries).toEqual([
        'DROP TABLE IF EXISTS "we""ird"',
        'DROP VIEW IF EXISTS "v"',
      ]);
    });

    it('attaches and detaches remote databases', async () => {
      state.queries.length = 0;
      await db.attachRemoteDuckDB('https://x.test/a.duckdb', 'remote');
      await db.detachDatabase('remote');
      expect(state.queries).toEqual([
        'ATTACH \'https://x.test/a.duckdb\' AS "remote" (READ_ONLY)',
        'DETACH "remote"',
      ]);
    });

    it('dropFile swallows engine errors', async () => {
      state.dropFileImpl = async () => { throw new Error('not registered'); };
      await expect(db.dropFile('ghost.csv')).resolves.toBeUndefined();
      state.dropFileImpl = async () => {};
      await db.dropFile('real.csv');
      expect(state.droppedFiles).toContain('real.csv');
    });
  });
});
