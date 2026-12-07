import * as fs from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

const key = path => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
export function withinFolder(folder, path) {
  const child = relative(key(folder), key(path));
  return child === '' || (!isAbsolute(child) && child !== '..' && !child.startsWith(`..${sep}`));
}
export const overlappingPaths = (a, b) => withinFolder(a, b) || withinFolder(b, a);
const conflict = message => Object.assign(new Error(message), { status: 409 });

// Colonies are direct children of local, cloud-account or custom containers.
export async function inspectSaveFolder(path, root, operations = fs) {
  if (!path || !root || !isAbsolute(path) || !isAbsolute(root) || key(dirname(path)) !== key(root) || key(path) === key(root)
    || ['save_files', 'cloud_save_files', 'auto_save'].includes(basename(path).toLowerCase())) {
    throw conflict('此路径不是独立的殖民地存档文件夹，不能删除存档根目录或公共目录');
  }
  const rootStat = await operations.lstat(root);
  const folderStat = await operations.lstat(path);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink() || !folderStat.isDirectory() || folderStat.isSymbolicLink()
    || key(await operations.realpath(root)) !== key(root) || key(await operations.realpath(path)) !== key(path)) {
    throw conflict('存档文件夹路径已改变或包含链接，请刷新列表后重试');
  }
  const digest = createHash('sha256');
  let fileCount = 0, saveCount = 0, backupCount = 0, size = 0, entryCount = 0;
  const record = (name, stat) => digest.update(JSON.stringify([name, stat.dev, stat.ino, stat.mode, stat.size, stat.mtimeMs, stat.ctimeMs]));
  record('', folderStat);
  async function visit(directory, depth = 0) {
    if (depth > 32) throw conflict('存档文件夹层级过深，无法确认删除范围');
    const entries = (await operations.readdir(directory, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      if (++entryCount > 10000) throw conflict('存档文件夹条目过多，无法确认删除范围');
      const fullPath = join(directory, entry.name);
      if (!withinFolder(path, fullPath)) throw conflict('存档文件夹中的路径超出删除范围');
      const stat = await operations.lstat(fullPath);
      if (stat.isSymbolicLink() || (!stat.isFile() && !stat.isDirectory())) throw conflict('存档文件夹包含链接或特殊文件，请先检查目录');
      record(relative(path, fullPath), stat);
      if (stat.isDirectory()) await visit(fullPath, depth + 1);
      else {
        fileCount++;
        size += stat.size;
        if (entry.name.toLowerCase().endsWith('.sav')) saveCount++;
        if (/\.sav(?:\..*)?\.bak$/i.test(entry.name)) backupCount++;
      }
    }
  }
  await visit(path);
  return { revision: digest.digest('hex'), fileCount, saveCount, backupCount, size, modified: folderStat.mtime.toISOString() };
}
