import * as fs from 'node:fs/promises';
import { inspectSaveFolder } from './save-folders.js';

const conflict = message => Object.assign(new Error(message), { status: 409 });

// Both the folder and its container are obtained from server discovery.
export async function deleteSaveFolder(entry, revision, operations = fs) {
  if (!entry?.path || !entry.root) throw new Error('请选择列表中的殖民地存档文件夹');
  if (!revision || revision !== entry.revision) throw conflict('存档文件夹列表已更新，请刷新列表并重新确认删除');
  const path = entry.path;
  try {
    for (let check = 0; check < 2; check++) {
      const current = await inspectSaveFolder(path, entry.root, operations);
      if (current.revision !== revision) throw conflict('存档文件夹中的文件已被游戏或其他程序更新，请刷新列表并重新确认删除');
    }
    // The absolute target, container and all descendants were checked above.
    await operations.rm(path, { recursive: true, force: false, maxRetries: 0 });
    return { path, name: entry.name, fileCount: entry.fileCount, saveCount: entry.saveCount };
  } catch (error) {
    if (!error.code) throw error;
    const code = error.code;
    const hint = ['EPERM', 'EACCES', 'EBUSY'].includes(code)
      ? '请先退出《缺氧》并等待 Steam 云同步结束。若仍失败，请检查文件的只读属性、运行 yarn start 的 Windows 用户对存档文件夹的“修改”权限，以及 Windows 安全中心是否阻止 node.exe 访问“文档”。'
      : code === 'ENOENT' ? '文件夹或其中的文件已移动或删除，请刷新存档列表。' : '请刷新存档列表后重试。';
    throw Object.assign(new Error(`删除存档文件夹失败。\n错误码：${code}\n失败操作：${error.syscall || '删除文件夹'}\n路径：${error.path || path}\n\n${hint}\n删除过程中失败可能已移除部分文件，请刷新列表检查剩余内容。`, { cause: error }), {
      code, status: ['EPERM', 'EACCES'].includes(code) ? 403 : code === 'EBUSY' ? 423 : code === 'ENOENT' ? 404 : 400,
    });
  }
}
