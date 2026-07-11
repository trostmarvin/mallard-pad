import { describe, it, expect } from 'vitest';
import { quoteIdent, quoteString, splitStatements, readerFor, kindFromName } from '../src/sql-utils.js';

describe('quoteIdent', () => {
  it('wraps in double quotes', () => expect(quoteIdent('orders')).toBe('"orders"'));
  it('escapes embedded double quotes', () => expect(quoteIdent('we"ird')).toBe('"we""ird"'));
  it('stringifies non-strings', () => expect(quoteIdent(42)).toBe('"42"'));
});

describe('quoteString', () => {
  it('wraps in single quotes', () => expect(quoteString('abc')).toBe("'abc'"));
  it('escapes embedded single quotes', () => expect(quoteString("O'Brien")).toBe("'O''Brien'"));
});

describe('splitStatements', () => {
  it('splits simple statements', () => {
    expect(splitStatements('SELECT 1; SELECT 2;')).toEqual(['SELECT 1', 'SELECT 2']);
  });

  it('handles a single statement without trailing semicolon', () => {
    expect(splitStatements('SELECT 1')).toEqual(['SELECT 1']);
  });

  it('ignores semicolons inside single-quoted strings', () => {
    expect(splitStatements("SELECT 'a;b'; SELECT 2")).toEqual(["SELECT 'a;b'", 'SELECT 2']);
  });

  it('handles escaped quotes inside strings', () => {
    expect(splitStatements("SELECT 'it''s;fine'; SELECT 1")).toEqual(["SELECT 'it''s;fine'", 'SELECT 1']);
  });

  it('ignores semicolons inside quoted identifiers', () => {
    expect(splitStatements('SELECT "a;b" FROM t; SELECT 1')).toEqual(['SELECT "a;b" FROM t', 'SELECT 1']);
  });

  it('ignores semicolons inside line comments', () => {
    expect(splitStatements('SELECT 1 -- trailing; comment\n; SELECT 2')).toEqual(['SELECT 1 -- trailing; comment', 'SELECT 2']);
  });

  it('handles a line comment at end of input without newline', () => {
    expect(splitStatements('SELECT 1; -- done; really')).toEqual(['SELECT 1', '-- done; really']);
  });

  it('ignores semicolons inside block comments', () => {
    expect(splitStatements('SELECT /* a;b */ 1; SELECT 2')).toEqual(['SELECT /* a;b */ 1', 'SELECT 2']);
  });

  it('handles an unterminated block comment', () => {
    expect(splitStatements('SELECT 1; /* open; forever')).toEqual(['SELECT 1', '/* open; forever']);
  });

  it('handles an unterminated string', () => {
    expect(splitStatements("SELECT 'oops; no end")).toEqual(["SELECT 'oops; no end"]);
  });

  it('ignores semicolons inside dollar-quoted strings', () => {
    expect(splitStatements('SELECT $$a;b$$; SELECT 2')).toEqual(['SELECT $$a;b$$', 'SELECT 2']);
  });

  it('ignores semicolons inside tagged dollar quotes', () => {
    expect(splitStatements('SELECT $q$a;$$b$q$; SELECT 2')).toEqual(['SELECT $q$a;$$b$q$', 'SELECT 2']);
  });

  it('does not treat a positional parameter as a dollar quote', () => {
    expect(splitStatements('SELECT $1; SELECT 2')).toEqual(['SELECT $1', 'SELECT 2']);
  });

  it('handles an unterminated dollar quote', () => {
    expect(splitStatements('SELECT $$open; forever')).toEqual(['SELECT $$open; forever']);
  });

  it('drops empty statements from doubled semicolons and whitespace', () => {
    expect(splitStatements(';;  ;\nSELECT 1;;')).toEqual(['SELECT 1']);
  });

  it('returns empty array for blank input', () => {
    expect(splitStatements('   \n  ')).toEqual([]);
  });
});

describe('readerFor / kindFromName', () => {
  it('maps csv-family kinds to read_csv_auto', () => {
    for (const k of ['csv', 'tsv', 'txt']) {
      expect(readerFor(k)('f.csv')).toBe("read_csv_auto('f.csv', sample_size=-1)");
    }
  });

  it('maps json-family kinds to read_json_auto', () => {
    for (const k of ['json', 'jsonl', 'ndjson']) {
      expect(readerFor(k)('f.json')).toBe("read_json_auto('f.json')");
    }
  });

  it('maps parquet to read_parquet', () => {
    expect(readerFor('parquet')('f.parquet')).toBe("read_parquet('f.parquet')");
  });

  it('returns null for unknown kinds', () => {
    expect(readerFor('xlsx')).toBeNull();
  });

  it('kindFromName extracts a supported extension case-insensitively', () => {
    expect(kindFromName('Data.CSV')).toBe('csv');
    expect(kindFromName('a.b.parquet')).toBe('parquet');
  });

  it('kindFromName sees through a compression suffix', () => {
    expect(kindFromName('data.csv.gz')).toBe('csv');
    expect(kindFromName('events.json.zst')).toBe('json');
    expect(kindFromName('logs.tsv.bz2')).toBe('tsv');
  });

  it('kindFromName returns null for unsupported names', () => {
    expect(kindFromName('report.xlsx')).toBeNull();
    expect(kindFromName('noext')).toBeNull();
    expect(kindFromName('archive.gz')).toBeNull();
  });
});
