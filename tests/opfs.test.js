import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { opfsAvailable, saveSourceFile, readSourceFile, deleteSourceFile } from '../src/opfs.js';

function installFakeOPFS() {
  const files = new Map();
  const dir = {
    async getFileHandle(name, opts) {
      if (!files.has(name)) {
        if (!opts?.create) throw new Error(`NotFound: ${name}`);
        files.set(name, new ArrayBuffer(0));
      }
      return {
        async createWritable() {
          return {
            async write(buf) { files.set(name, buf); },
            async close() {},
          };
        },
        async getFile() {
          return { async arrayBuffer() { return files.get(name); } };
        },
      };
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
