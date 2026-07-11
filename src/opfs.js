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
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(buffer);
  await writable.close();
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
  } catch { /* already gone */ }
}
