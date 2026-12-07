import { chromium } from '@playwright/test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createApp } from '../src/server.js';

// Controlled API fixtures cover edge states without requiring game saves.
const duplicant = {
  id: '0:0', instanceId: 1, name: '<b>旧版姓名</b>', model: 'Minion', arrivalCycle: 0,
  attributes: [], amounts: [], traits: [], totalExperience: 1000000,
  masteredSkills: ['SkillA', 'SkillB'], grantedSkills: [], interests: [{ hash: 1, value: 1 }, { hash: 2, value: 1 }],
  priorities: [], forbiddenFoods: ['MushBar', 'BasicPlantFood'],
};
const tech = (id, complete, requires = []) => ({ id, label: id, description: '', complete, requires, editable: true, progress: [{ id: 'basic', value: complete ? 0 : 7 }] });
const fixture = {
  sessionId: 'fixture', filename: 'fixture.sav', path: null, size: 100,
  info: { baseName: '回归检查', saveMajorVersion: 7, saveMinorVersion: 38, numberOfCycles: 1, dlcIds: [] },
  world: { width: 100, height: 100 }, worlds: [], geysers: [], geyserCapabilities: { types: [], reason: '测试界面' },
  duplicants: [duplicant], duplicantCreation: [],
  skillsByModel: { Minion: ['SkillA', 'SkillB'].map(id => ({ id, label: id, description: '', group: 'Mining', groupLabel: '挖掘', requires: [] })) },
  interestTypes: [{ hash: 1, label: '挖掘' }, { hash: 2, label: '建造' }],
  colony: { techs: [tech('A', false), tech('B', false, ['A'])], targetResearchId: 'B', activeResearchId: 'A', printing: { remainingSeconds: 0, available: false } },
  routines: { schedules: [], assignments: [], scheduleGroups: [], choreTypes: [], priorityLevels: [], foodTypes: [{ id: 'MushBar', label: '糊糊' }, { id: 'BasicPlantFood', label: '米虱' }] },
};
const app = createApp({ discover: async () => ({ saves: [], roots: [] }) });
await new Promise(resolve => app.listen(0, '127.0.0.1', resolve));
const executablePath = process.env.BROWSER_PATH || ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
let browser;
try {
  browser = await chromium.launch({ executablePath, headless: true });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/api/upload', route => route.fulfill({ json: fixture }));
  await page.goto(`http://127.0.0.1:${app.address().port}`);
  const upload = async () => {
    await page.locator('#file-input').setInputFiles({ name: 'fixture.sav', mimeType: 'application/octet-stream', buffer: Buffer.from('fixture') });
    await page.locator('#identity-name').waitFor({ state: 'attached' });
    await page.locator('#loading').waitFor({ state: 'hidden' });
  };
  await upload();
  assert.ok(await page.locator('#export-button').isEnabled(), 'legacy name must allow unchanged exports');
  await page.getByRole('tab', { name: '工作与饮食' }).click();
  await page.locator('[data-food="MushBar"]').check();
  await page.locator('[data-food="MushBar"]').uncheck();
  assert.equal(await page.locator('#changes-summary').textContent(), '尚未修改');
  await page.getByRole('tab', { name: '技能履历' }).click();
  await page.locator('[data-interest="1"]').uncheck();
  await page.locator('[data-interest="1"]').check();
  await page.locator('[data-skill="SkillA"]').uncheck();
  await page.locator('[data-skill="SkillA"]').check();
  assert.equal(await page.locator('#changes-summary').textContent(), '尚未修改');
  await page.getByLabel('挖掘兴趣强度', { exact: true }).fill('1.001');
  assert.equal(await page.locator('#changes-summary').textContent(), '1 项修改待导出');
  await page.locator('#preview-button').click();
  assert.match(await page.locator('#changes-list').textContent(), /1\.001/);
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();
  await page.getByLabel('挖掘兴趣强度', { exact: true }).fill('1');
  assert.equal(await page.locator('#changes-summary').textContent(), '尚未修改');
  await page.locator('[data-workspace="colony"]').click();
  assert.match(await page.locator('#printing-status').textContent(), /等待游戏更新/);
  await page.locator('#printing-now').click();
  assert.equal(await page.locator('#changes-summary').textContent(), '1 项修改待导出');
  await page.locator('#preview-button').click();
  assert.match(await page.locator('#changes-list').textContent(), /打印舱可打印状态.*等待中.*可打印/);
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();
  await page.locator('#printing-reset').click();
  await page.locator('[data-tech="B"]').check();
  assert.equal(await page.locator('#research-target').textContent(), '未选择研究目标');
  await page.locator('#preview-button').click();
  const preview = await page.locator('#changes-list').textContent();
  assert.match(preview, /研究进度/);
  assert.match(preview, /研究目标/);
  assert.match(preview, /当前研究/);
  await page.getByRole('button', { name: '继续编辑', exact: true }).click();
  await page.locator('[data-tech="A"]').uncheck();
  assert.equal(await page.locator('#changes-summary').textContent(), '尚未修改');
  assert.equal(await page.locator('#research-target').textContent(), '当前目标：B');
  assert.match(await page.locator('[data-tech="B"]').locator('..').textContent(), /basic 7/);
  fixture.colony.printing.remainingSeconds = -5;
  await upload();
  assert.ok(await page.locator('#export-button').isEnabled(), 'unchanged native negative countdown must be preserved');
  await page.locator('#printing-seconds').fill('-6');
  assert.ok(await page.locator('#export-button').isDisabled());
  await page.locator('#printing-reset').click();
  assert.ok(await page.locator('#export-button').isEnabled());
  assert.deepEqual(errors, []);
  console.log('Editor regression browser check passed: reversible selections, legacy names/countdowns, printing availability, research progress/queue preview and restoration.');
} finally {
  await browser?.close();
  await new Promise(resolve => app.close(resolve));
}
