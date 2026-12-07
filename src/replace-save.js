import * as fs from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

const conflict = message => Object.assign(new Error(message), { status: 409 });
async function optionalStat(operations, path) {
  try { return await operations.lstat(path); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

// All destination paths are derived from a server-loaded source, never from
// request parameters. Exclusive hard links followed by unlink give rename
// semantics without replacing a file another process created in between.
export async function replaceSaveFile(path, originalBytes, outputBytes, operations = fs) {
  try { return await performReplacement(path, originalBytes, outputBytes, operations); }
  catch (error) {
    let systemError = error;
    while (!systemError.code && systemError.cause) systemError = systemError.cause;
    if (!systemError.code) throw error;
    const code = systemError.code;
    const operation = systemError.syscall || '文件操作';
    const affectedPath = systemError.path || path;
    let hint = '';
    if (['EPERM', 'EACCES', 'EBUSY'].includes(code)) {
      hint = '请先退出《缺氧》并等待 Steam 云同步结束，重新载入存档后再试。如果仍失败，请检查存档及 .bak 的只读属性、当前 Windows 用户对存档文件夹的“修改”权限，以及 Windows 安全中心是否阻止 node.exe 访问“文档”。';
    } else if (['ENOTSUP', 'EOPNOTSUPP', 'EXDEV'].includes(code)) {
      hint = '当前文件系统可能不支持此处使用的硬链接，请导出新存档并手动复制到游戏存档目录。';
    }
    const detail = `错误码：${code}\n失败操作：${operation}\n原存档：${path}\n路径：${affectedPath}${systemError.dest ? `\n目标：${systemError.dest}` : ''}`;
    throw Object.assign(new Error(`${error.message}\n\n${detail}${hint ? `\n\n${hint}` : ''}`, { cause: error }), {
      code, syscall: operation, path: affectedPath,
      status: error.status || (['EPERM', 'EACCES'].includes(code) ? 403 : code === 'EBUSY' ? 423 : 400),
    });
  }
}

async function performReplacement(path, originalBytes, outputBytes, operations) {
  if (!path || !path.toLowerCase().endsWith('.sav')) throw new Error('请从「存档管理」载入需要替换的存档');
  const source = await operations.lstat(path);
  const canonical = await operations.realpath(path);
  const samePath = process.platform === 'win32'
    ? canonical.toLowerCase() === resolve(path).toLowerCase()
    : canonical === resolve(path);
  if (!source.isFile() || source.isSymbolicLink() || !samePath) throw conflict('原存档路径已改变，请重新载入存档');
  const ensureUnchanged = async () => {
    if (!(await operations.readFile(path)).equals(originalBytes)) throw conflict('原存档已被游戏或其他程序更新，请重新载入后再替换');
  };
  await ensureUnchanged();
  const backupPath = `${path}.bak`;
  const temporaryPath = join(dirname(path), `.${basename(path)}.${randomUUID()}.tmp`);
  let archivedBackupPath = null;
  let staged = false, backupCreated = false, sourceRemoved = false, installed = false;
  try {
    const file = await operations.open(temporaryPath, 'wx', source.mode & 0o777);
    staged = true;
    try { await file.writeFile(outputBytes); await file.sync(); }
    finally { await file.close(); }
    if (!(await operations.readFile(temporaryPath)).equals(outputBytes)) throw new Error('新存档写入校验失败');
    await ensureUnchanged();

    const previousBackup = await optionalStat(operations, backupPath);
    if (previousBackup) {
      if (!previousBackup.isFile() || previousBackup.isSymbolicLink()) throw new Error('备份路径不是普通文件，无法替换存档');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const archive = `${path}.${stamp}.${randomUUID().slice(0, 8)}.bak`;
      await operations.link(backupPath, archive);
      archivedBackupPath = archive;
      await operations.unlink(backupPath);
    }
    await ensureUnchanged();
    await operations.link(path, backupPath);
    backupCreated = true;
    if (!(await operations.readFile(backupPath)).equals(originalBytes)) throw conflict('原存档在替换期间发生变化，请重新载入');
    await operations.unlink(path);
    sourceRemoved = true;
    await operations.link(temporaryPath, path);
    installed = true;
    if (!(await operations.readFile(path)).equals(outputBytes)) throw new Error('替换后的存档未通过文件校验');
    return { path, backupPath, archivedBackupPath };
  } catch (error) {
    try {
      if (installed) {
        // Preserve an external update instead of deleting it during rollback.
        if (!(await operations.readFile(path)).equals(outputBytes)) throw new Error('目标文件已被其他程序更新');
        await operations.unlink(path);
      }
      if (sourceRemoved) {
        await operations.link(backupPath, path);
        await operations.unlink(backupPath);
      } else if (backupCreated) {
        const [current, backup] = await Promise.all([operations.lstat(path), operations.lstat(backupPath)]);
        if (current.dev !== backup.dev || current.ino !== backup.ino) throw new Error('原文件与备份关联已改变');
        await operations.unlink(backupPath);
      }
      if (archivedBackupPath) {
        if (!await optionalStat(operations, backupPath)) {
          await operations.link(archivedBackupPath, backupPath);
          await operations.unlink(archivedBackupPath);
        }
      }
    } catch (rollbackError) {
      throw new Error(`替换失败，自动恢复未完成。原始数据备份位于 ${backupPath}${archivedBackupPath ? `；旧备份位于 ${archivedBackupPath}` : ''}。${rollbackError.message}`, { cause: error });
    }
    if (error.status) throw error;
    throw new Error(`替换失败，原存档已保留：${error.message}`, { cause: error });
  } finally {
    if (staged) await operations.unlink(temporaryPath).catch(() => {});
  }
}
