import test from 'node:test';
import assert from 'node:assert/strict';
import { applyEdits, describeDuplicants, behavior } from '../src/duplicants.js';
import { applyColonyEdits, describeColony, globalBehavior } from '../src/progression.js';

const catalog = { traits: [], skills: [], interests: [{ hash: 1 }, { hash: 2 }] };
function duplicantSave(name = '原始姓名') {
  return { header: { gameInfo: { saveMajorVersion: 7, saveMinorVersion: 38 } }, gameObjects: [{ name: 'Minion', gameObjects: [{ behaviors: [
    { name: 'MinionIdentity', templateData: { name, model: { name: 'Minion' } } },
    { name: 'MinionResume', templateData: { totalExperienceGained: 100, MasteryBySkillID: [['legacy-a', true], ['legacy-b', true]], GrantedSkillIDs: [], AptitudeBySkillGroup: [[{ hash: 1 }, 1], [{ hash: 2 }, 2]], currentHat: 'keep', targetHat: 'keep' } },
    { name: 'ConsumableConsumer', templateData: { forbiddenTagSet: [{ name: 'MushBar', hash: 11, custom: 'keep' }, { name: 'BasicPlantFood', hash: 22 }] } },
  ] }] }] };
}

test('selection order alone preserves saved skills, hats, interests and food tags', () => {
  const save = duplicantSave(), snapshot = structuredClone(save), edits = describeDuplicants(save);
  for (const field of ['masteredSkills', 'interests', 'forbiddenFoods']) edits[0][field].reverse();
  assert.deepEqual(applyEdits(save, edits, catalog), save);
  assert.deepEqual(save, snapshot);
  for (const field of ['masteredSkills', 'interests', 'forbiddenFoods']) {
    const invalid = describeDuplicants(save);
    invalid[0][field].push(invalid[0][field][0]);
    assert.throws(() => applyEdits(save, invalid, catalog), /重复/);
  }
});

test('editing another field preserves legacy names and validates newly submitted names', () => {
  for (const name of ['  原始姓名  ', '<b>模组姓名</b>', '很长的名字'.repeat(10)]) {
    const save = duplicantSave(name), edits = describeDuplicants(save);
    edits[0].totalExperience = 200;
    const result = applyEdits(save, edits, catalog);
    assert.equal(behavior(result.gameObjects[0].gameObjects[0], 'MinionIdentity').templateData.name, name);
    assert.equal(describeDuplicants(result)[0].totalExperience, 200);
    edits[0].name = '<b>新姓名</b>';
    assert.throws(() => applyEdits(save, edits, catalog), /姓名/);
  }
});

test('printing edits preserve untouched research progress and queue, including completed targets', () => {
  const save = { header: { gameInfo: {} }, gameObjects: [{ name: 'SaveGame', gameObjects: [{ behaviors: [
    { name: 'Research', templateData: { saveData: { techs: [{ techId: 'FarmingTech', complete: true, inventoryIDs: ['basic'], inventoryValues: [7] }], targetResearchId: 'FarmingTech', activeResearchId: 'FarmingTech' } } },
    { name: 'Immigration', templateData: { timeBeforeSpawn: 0, bImmigrantAvailable: false, spawnIdx: 123 } },
  ] }] }] };
  const edit = describeColony(save);
  edit.printing.available = true;
  const result = applyColonyEdits(save, edit);
  assert.deepEqual(globalBehavior(result, 'Research'), globalBehavior(save, 'Research'));
  assert.deepEqual(describeColony(result).printing, { remainingSeconds: 0, available: true });
  assert.equal(globalBehavior(result, 'Immigration').templateData.spawnIdx, 123);
  assert.equal(globalBehavior(save, 'Immigration').templateData.bImmigrantAvailable, false);
});
