// Origin Private File System persistence for imported source files.
const DIR = 'sources';

async function sourcesDir(create = true) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DIR, { create });
}

export function opfsAvailable() {
  return !!(navigator.storage && navigator.storage.getDirectory);
}

export async function saveSourceFile(name, buffer) {
  const dir = await sourcesDir();
  const tmpName = `${name}.tmp`;
  // Write to a temp file first, then atomically move it into place. This keeps
  // any pre-existing good copy of `name` intact until the full write succeeds:
  // createWritable() truncates its target immediately, so writing straight to
  // `name` would destroy the old file if write/close is interrupted (crash,
  // tab close, QuotaExceededError mid-write).
  const tmpHandle = await dir.getFileHandle(tmpName, { create: true });
  try {
    const writable = await tmpHandle.createWritable();
    try {
      await writable.write(buffer);
      await writable.close();
    } catch (e) {
      // Best-effort abort so we don't leak a half-open writable.
      try { await writable.abort?.(); } catch { /* ignore */ }
      throw e;
    }
    // Fully written — now swap it into place. Prefer FileSystemFileHandle.move,
    // which renames within the same directory atomically.
    if (typeof tmpHandle.move === 'function') {
      await tmpHandle.move(name);
    } else {
      // Fallback for environments without move(): copy the temp bytes into the
      // real handle, then drop the temp. This reopens the truncation window on
      // `name`, but only after the temp file already holds the complete bytes.
      const bytes = await (await tmpHandle.getFile()).arrayBuffer();
      const handle = await dir.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(bytes);
      await writable.close();
      await dir.removeEntry(tmpName);
    }
  } catch (e) {
    // On any failure, clean up the temp file (the original `name` is untouched)
    // and rethrow so callers (sources.js) can surface a toast.
    try { await dir.removeEntry(tmpName); } catch { /* already gone */ }
    throw e;
  }
}

export async function readSourceFile(name) {
  const dir = await sourcesDir(false);
  const handle = await dir.getFileHandle(name);
  const file = await handle.getFile();
  return file.arrayBuffer();
}

export async function deleteSourceFile(name) {
  try {
    const dir = await sourcesDir(false);
    await dir.removeEntry(name);
    // Also drop any stale temp left behind by an interrupted write.
    try { await dir.removeEntry(`${name}.tmp`); } catch { /* none */ }
  } catch { /* already gone */ }
}
