import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { opfsAvailable, saveSourceFile, readSourceFile, deleteSourceFile } from '../src/opfs.js';

// `failWrite` lets a test simulate a crash/quota error partway through writing
// the temp file (createWritable has already truncated it to zero).
function installFakeOPFS({ failWrite = false } = {}) {
  const files = new Map();
  let dir;
  function makeHandle(name) {
    return {
      name,
      async createWritable() {
        // Real OPFS truncates the target to zero the moment the writable opens.
        files.set(name, new ArrayBuffer(0));
        return {
          async write(buf) {
            if (failWrite) throw new DOMException('quota', 'QuotaExceededError');
            files.set(name, buf);
          },
          async close() {},
          async abort() {},
        };
      },
      async move(newName) {
        files.set(newName, files.get(name));
        files.delete(name);
        name = newName;
        this.name = newName;
      },
      async getFile() {
        return { async arrayBuffer() { return files.get(name); } };
      },
    };
  }
  dir = {
    async getFileHandle(name, opts) {
      if (!files.has(name)) {
        if (!opts?.create) throw new Error(`NotFound: ${name}`);
        files.set(name, new ArrayBuffer(0));
      }
      return makeHandle(name);
    },
    async removeEntry(name) {
      if (!files.delete(name)) throw new Error(`NotFound: ${name}`);
    },
  };
  const root = { async getDirectoryHandle() { return dir; } };
  Object.defineProperty(navigator, 'storage', {
    value: { getDirectory: async () => root },
    configurable: true,
  });
  return files;
}

describe('opfs', () => {
  let files;
  beforeEach(() => { files = installFakeOPFS(); });
  afterEach(() => { delete navigator.storage; });

  it('opfsAvailable reflects navigator.storage support', () => {
    expect(opfsAvailable()).toBe(true);
    Object.defineProperty(navigator, 'storage', { value: undefined, configurable: true });
    expect(opfsAvailable()).toBe(false);
  });

  it('saves and reads a file', async () => {
    const buf = new TextEncoder().encode('a,b\n1,2').buffer;
    await saveSourceFile('t.csv', buf);
    const back = await readSourceFile('t.csv');
    expect(new TextDecoder().decode(back)).toBe('a,b\n1,2');
  });

  it('writes atomically via a temp file and leaves no temp behind', async () => {
    const buf = new TextEncoder().encode('hello').buffer;
    await saveSourceFile('t.csv', buf);
    // Final file has the bytes...
    expect(new TextDecoder().decode(await readSourceFile('t.csv'))).toBe('hello');
    // ...and no temp file is left behind.
    expect(files.has('t.csv.tmp')).toBe(false);
    // Sanity: only the final file exists.
    expect([...files.keys()]).toEqual(['t.csv']);
  });

  it('a failed write does NOT destroy the pre-existing file, and propagates', async () => {
    // Seed a good, existing copy.
    await saveSourceFile('t.csv', new TextEncoder().encode('original').buffer);
    expect(new TextDecoder().decode(await readSourceFile('t.csv'))).toBe('original');

    // Now make writes fail (simulated quota error mid-write).
    files = installFakeOPFS({ failWrite: true });
    // Re-seed the existing file in the fresh mock so we can prove it survives.
    files.set('t.csv', new TextEncoder().encode('original').buffer);

    await expect(
      saveSourceFile('t.csv', new TextEncoder().encode('new bytes').buffer),
    ).rejects.toThrow(/quota/i);

    // The pre-existing final file is untouched (never truncated).
    expect(files.has('t.csv')).toBe(true);
    expect(new TextDecoder().decode(files.get('t.csv'))).toBe('original');
    // The temp file was cleaned up.
    expect(files.has('t.csv.tmp')).toBe(false);
  });

  it('deleteSourceFile also removes a stale temp file', async () => {
    await saveSourceFile('x.csv', new ArrayBuffer(1));
    files.set('x.csv.tmp', new ArrayBuffer(1)); // simulate leftover temp
    await deleteSourceFile('x.csv');
    expect(files.has('x.csv')).toBe(false);
    expect(files.has('x.csv.tmp')).toBe(false);
  });

  it('reading a missing file throws', async () => {
    await expect(readSourceFile('missing.csv')).rejects.toThrow();
  });

  it('deletes a file and swallows deleting a missing one', async () => {
    await saveSourceFile('x.csv', new ArrayBuffer(1));
    await deleteSourceFile('x.csv');
    expect(files.has('x.csv')).toBe(false);
    await expect(deleteSourceFile('x.csv')).resolves.toBeUndefined();
  });
});
