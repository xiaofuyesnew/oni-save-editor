import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { basename, extname, join } from 'node:path';
import { discoverSaves } from './saves.js';
import { parseDocument, writeDocument } from './parser.js';
import { applyEdits, describeDuplicants } from './duplicants.js';
import { getCatalog } from './catalog.js';
import { applyGeyserEdits, describeGeysers, describeWorlds, geyserCapabilities } from './geysers.js';
import { readTranslations } from './catalog.js';
import { availableSkills, describeColony, applyColonyEdits } from './progression.js';
import { creationCapabilities, applyDuplicantAdditions } from './duplicant-creation.js';
import { replaceSaveFile } from './replace-save.js';
import { deleteSaveFolder } from './delete-save.js';
import { overlappingPaths, withinFolder } from './save-folders.js';
import { describeSchedules, applyScheduleEdits } from './routines.js';
import { choreTypes, foodTypes, priorityLevels, scheduleGroups } from './routine-data.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const MAX_UPLOAD = 128 * 1024 * 1024;
const json = (res, data, status = 200) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
async function readBody(req, limit = 2 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error(`文件或请求过大（上限 ${Math.round(limit / 1024 / 1024)} MB）`);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function createApp({ discover = discoverSaves, replaceFile = replaceSaveFile, deleteFolder = deleteSaveFolder, logError = (...args) => console.error(...args) } = {}) {
  const sessions = new Map();
  const modifying = new Set();
  const pathKey = path => process.platform === 'win32' ? path.toLowerCase() : path;
  const isModifying = path => [...modifying].some(key => overlappingPaths(key, path));
  let discovered = new Map();
  let discoveredFolders = new Map();
  const catalog = getCatalog();
  const strings = readTranslations(catalog.gameDir || '');
  function prepareLoad(bytes, filename, path = null) {
    const document = parseDocument(bytes);
    const sessionId = randomUUID();
    const worlds = describeWorlds(document.save, strings);
    const data = { sessionId, filename, path, size: bytes.length, info: document.save.header.gameInfo, build: document.save.header.buildVersion, world: { width: document.save.world.WidthInCells, height: document.save.world.HeightInCells }, duplicants: describeDuplicants(document.save), worlds, geysers: describeGeysers(document.save, catalog.geyserTypes, worlds), geyserCapabilities: geyserCapabilities(document.save, catalog.geyserTypes) };
    data.duplicantCreation=creationCapabilities(document.save);
    data.skillsByModel=Object.fromEntries([...new Set(data.duplicants.map(d=>d.model))].map(model=>[model,availableSkills(document.save,model,catalog)]));
    data.interestTypes=catalog.interests.filter(i=>!i.dlc||data.info.dlcIds?.includes(i.dlc));
    data.colony=describeColony(document.save,strings);
    data.routines={...describeSchedules(document.save),choreTypes:choreTypes(strings),foodTypes:foodTypes(document.save,strings),priorityLevels,scheduleGroups};
    return { document, data, created: Date.now() };
  }
  function remember(session) {
    for (const [id, entry] of sessions) if (Date.now() - entry.created > 2 * 60 * 60 * 1000) sessions.delete(id);
    if (sessions.size >= 3) sessions.delete(sessions.keys().next().value);
    sessions.set(session.data.sessionId, session);
    return session.data;
  }
  const load = (bytes, filename, path = null) => remember(prepareLoad(bytes, filename, path));
  function generateOutput(session, { duplicants, duplicantAdditions, colony, geysers, routines }) {
    const scheduled=applyScheduleEdits(session.document.save,routines);
    const dupeEdits = applyEdits(scheduled, duplicants || session.data.duplicants, catalog);
    const added = applyDuplicantAdditions(dupeEdits, duplicantAdditions, catalog);
    const edited = applyGeyserEdits(applyColonyEdits(added, colony, strings), geysers, catalog.geyserTypes);
    return writeDocument(session.document, edited);
  }
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; frame-ancestors 'none'");
    try {
      // Keep this local file reader accessible only through the loopback app.
      const address = `http://${req.headers.host}`;
      const host = (req.headers.host || '').split(':')[0];
      if (!['127.0.0.1', 'localhost'].includes(host) || (req.headers.origin && req.headers.origin !== address)) return json(res, { error: '请求来源无效' }, 403);
      const url = new URL(req.url, address);
      if (req.method === 'GET' && url.pathname === '/api/catalog') return json(res, catalog);
      if (req.method === 'GET' && url.pathname === '/api/saves') {
        const result = await discover();
        discovered = new Map(result.saves.map(entry => [entry.id, entry]));
        discoveredFolders = new Map((result.folders || []).map(entry => [entry.id, entry]));
        return json(res, result);
      }
      if (req.method === 'POST' && url.pathname === '/api/delete-save-folder') {
        const { id, revision } = JSON.parse((await readBody(req)).toString('utf8'));
        const entry = discoveredFolders.get(id);
        if (!entry) return json(res, { error: '存档文件夹已移动或不存在，请刷新存档列表' }, 404);
        const key = pathKey(entry.path);
        if (isModifying(key)) return json(res, { error: '此文件夹中的存档正在载入、删除或替换，请稍后刷新列表' }, 409);
        modifying.add(key);
        try {
          const deleted = await deleteFolder(entry, revision);
          for (const session of sessions.values()) {
            if (session.data.path && withinFolder(entry.path, session.data.path)) {
              session.data.path = null;
              session.data.sourceDeleted = true;
            }
          }
          for (const [saveId, save] of discovered) if (withinFolder(entry.path, save.path)) discovered.delete(saveId);
          discoveredFolders.delete(id);
          return json(res, { deleted });
        } finally { modifying.delete(key); }
      }
      if (req.method === 'POST' && url.pathname === '/api/load') {
        const { id } = JSON.parse((await readBody(req)).toString('utf8'));
        if (!discovered.size) discovered = new Map((await discover()).saves.map(entry => [entry.id, entry]));
        const entry = discovered.get(id);
        if (!entry) return json(res, { error: '存档已移动或不存在，请刷新存档列表' }, 404);
        const key = pathKey(entry.path);
        if (isModifying(key)) return json(res, { error: '此存档或所属文件夹正在删除或替换，请稍后刷新列表' }, 409);
        modifying.add(key);
        try { return json(res, load(await readFile(entry.path), entry.name, entry.path)); }
        finally { modifying.delete(key); }
      }
      if (req.method === 'POST' && url.pathname === '/api/upload') {
        const filename = basename(decodeURIComponent(req.headers['x-filename'] || 'imported.sav'));
        if (!filename.toLowerCase().endsWith('.sav')) throw new Error('请选择 .sav 格式的缺氧存档');
        return json(res, load(await readBody(req, MAX_UPLOAD), filename));
      }
      if (req.method === 'POST' && ['/api/export', '/api/replace'].includes(url.pathname)) {
        const edits = JSON.parse((await readBody(req)).toString('utf8'));
        const session = sessions.get(edits.sessionId);
        if (!session || Date.now() - session.created > 2 * 60 * 60 * 1000) return json(res, { error: '编辑会话已过期，请重新导入存档' }, 410);
        if (url.pathname === '/api/replace') {
          if (session.data.sourceDeleted) return json(res, { error: '原存档已删除，当前编辑仍可导出为新存档' }, 409);
          if (!session.data.path) throw new Error('导入文件未提供原始路径，请从「存档管理」载入后使用替换功能');
          const path = session.data.path;
          const key = pathKey(path);
          if (isModifying(key)) return json(res, { error: '此存档或所属文件夹正在删除或替换，请稍后重新载入' }, 409);
          modifying.add(key);
          try {
            const output = generateOutput(session, edits);
            if (output.equals(session.document.bytes)) return json(res, { error: '尚未修改存档，无需替换' }, 409);
            // Prepare the new editor session before touching files. Its bytes
            // are verified against both the staged and installed files.
            const next = prepareLoad(output, session.data.filename, path);
            next.data.replacement = await replaceFile(path, session.document.bytes, output);
            for (const [id, entry] of sessions) if (entry.data.path === path) sessions.delete(id);
            discovered = new Map();
            discoveredFolders = new Map();
            return json(res, remember(next));
          } finally { modifying.delete(key); }
        }
        const output = generateOutput(session, edits);
        const filename = session.data.filename.replace(/\.sav$/i, '') + '-edited.sav';
        res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': `attachment; filename="colony-edited.sav"; filename*=UTF-8''${encodeURIComponent(filename)}`, 'Content-Length': output.length, 'Cache-Control': 'no-store' });
        return res.end(output);
      }
      if (req.method !== 'GET' || url.pathname.startsWith('/api/')) return json(res, { error: '接口不存在' }, 404);
      const files = { '/': 'index.html', '/app.js': 'app.js', '/geysers-ui.js': 'geysers-ui.js', '/colony-ui.js':'colony-ui.js', '/routines-ui.js':'routines-ui.js', '/progression-rules.js':'progression-rules.js', '/edit-values.js':'edit-values.js', '/style.css': 'style.css', '/favicon.svg': 'favicon.svg' };
      const file = files[url.pathname];
      if (!file) return json(res, { error: '页面不存在' }, 404);
      const content = await readFile(join(publicDir, file));
      const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }[extname(file)];
      res.writeHead(200, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-cache' });
      res.end(content);
    } catch (error) {
      const action = req.url?.split('?')[0];
      if (action === '/api/replace') logError('[备份并替换失败]', error);
      if (action === '/api/delete-save-folder') logError('[删除存档文件夹失败]', error);
      if (!res.headersSent) json(res, { error: error.code === 'ENOENT' && action !== '/api/delete-save-folder' ? '找不到指定文件' : error.message || '存档处理失败' }, error.status || 400);
      else res.end();
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT || 3180);
  const app = createApp();
  app.on('error', error => {
    console.error(error.code === 'EADDRINUSE' ? `端口 ${port} 已被占用。可设置 PORT 使用其他端口。` : error.message);
    process.exitCode = 1;
  });
  app.listen(port, '127.0.0.1', () => console.log(`缺氧存档工坊已启动：http://127.0.0.1:${port}\n按 Ctrl+C 停止服务。`));
}
