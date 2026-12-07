import { readdir, open, realpath, lstat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { inspectSaveFolder, withinFolder } from './save-folders.js';

export function saveRoots() {
  const home = homedir();
  return [...new Set([
    process.env.ONI_SAVE_DIR,
    join(home, 'Documents', 'Klei', 'OxygenNotIncluded'),
    join(home, 'OneDrive', 'Documents', 'Klei', 'OxygenNotIncluded'),
    process.env.OneDrive && join(process.env.OneDrive, 'Documents', 'Klei', 'OxygenNotIncluded'),
  ].filter(Boolean))];
}
// Identifies the listed file version, including replacement at the same path.
export function saveRevision(stat) {
  return createHash('sha256').update([stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(':')).digest('hex');
}
export async function readSaveHeader(path) {
  const file = await open(path, 'r');
  try {
    const prefix = Buffer.alloc(16);
    const first = await file.read(prefix, 0, 16, 0);
    if (first.bytesRead !== 16) throw new Error('存档头不完整');
    const length = prefix.readUInt32LE(4);
    const offset = prefix.readUInt32LE(8) >= 1 ? 16 : 12;
    if (length > 1024 * 1024 || length < 2) throw new Error('存档头长度无效');
    const data = Buffer.alloc(length);
    const second = await file.read(data, 0, length, offset);
    if (second.bytesRead !== length) throw new Error('存档信息不完整');
    return JSON.parse(data.toString('utf8'));
  } finally { await file.close(); }
}
export async function discoverSaves({ roots = saveRoots(), customRoot = process.env.ONI_SAVE_DIR } = {}) {
  const saves = [];
  const seen = new Set();
  const candidates = new Map();
  async function visit(path, source, depth = 0, folder = null) {
    if (depth > 8) return;
    let entries;
    try { entries = await readdir(path, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      const fullPath = join(path, entry.name);
      if (entry.isDirectory()) await visit(fullPath, source, depth + 1, folder);
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.sav')) {
        try {
          const resolved = await realpath(fullPath);
          if (seen.has(resolved)) continue;
          seen.add(resolved);
          const stat = await lstat(resolved);
          const info = await readSaveHeader(resolved);
          saves.push({ id: createHash('sha256').update(resolved).digest('hex').slice(0, 24), name: entry.name, path: resolved, source, size: stat.size, modified: stat.mtime.toISOString(), revision: saveRevision(stat), folderId: folder && withinFolder(folder.path, resolved) ? folder.id : null, info });
        } catch { /* Skip unreadable or incomplete saves. File upload remains available. */ }
      }
    }
  }
  async function colonies(root, source) {
    let canonical, entries;
    try { canonical = await realpath(root); entries = await readdir(root, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) {
      if (!entry.isDirectory() || ['auto_save', 'save_files', 'cloud_save_files'].includes(entry.name.toLowerCase())) continue;
      const path = join(canonical, entry.name);
      const id = createHash('sha256').update(path).digest('hex').slice(0, 24);
      const folder = { id, name: entry.name, path, root: canonical, source };
      candidates.set(id, folder);
      await visit(path, source, 0, folder);
    }
    // Keep legacy loose saves loadable; already grouped files are de-duplicated.
    await visit(canonical, source);
  }
  async function cloud(root) {
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); } catch { return; }
    for (const entry of entries) if (entry.isDirectory()) await colonies(join(root, entry.name), '云存档');
  }
  for (const root of roots) {
    const name = basename(root).toLowerCase();
    if (name === 'save_files') await colonies(root, '本地');
    else if (name === 'cloud_save_files') await cloud(root);
    else {
      let containers = false;
      try { const names = (await readdir(root)).map(name => name.toLowerCase()); containers = names.includes('save_files') || names.includes('cloud_save_files'); } catch { /* Missing scan root. */ }
      if (containers || name === 'oxygennotincluded' || (customRoot && resolve(root) !== resolve(customRoot))) {
        await colonies(join(root, 'save_files'), '本地');
        await cloud(join(root, 'cloud_save_files'));
      } else await colonies(root, '自定义');
    }
  }
  const folders = [];
  for (const folder of candidates.values()) {
    try {
      const snapshot = await inspectSaveFolder(folder.path, folder.root);
      if (snapshot.saveCount || snapshot.backupCount) folders.push({ ...folder, ...snapshot });
    } catch (error) {
      if (saves.some(save => save.folderId === folder.id)) folders.push({ ...folder, revision: null, error: error.message });
    }
  }
  saves.sort((a, b) => b.modified.localeCompare(a.modified));
  folders.sort((a, b) => (saves.find(save => save.folderId === b.id)?.modified || b.modified || '').localeCompare(saves.find(save => save.folderId === a.id)?.modified || a.modified || ''));
  return { saves, folders, roots };
}
