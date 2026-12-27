import assert from 'node:assert/strict';
import test from 'node:test';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';
import { openFileDrawerIndex, twoFileHarness } from './workspace-echo-test-utils.mjs';

async function select(harness, index) {
  await openFileDrawerIndex(harness, index);
  return harness.key('enter');
}

async function beginInsert(harness) {
  await harness.runFirst(await select(harness, 0));
  harness.setModel({ ...harness.model, fileDrawerOpen: false, focusPane: 'editor' });
  await harness.key('i');
  const commands = await harness.key('x');
  assert.equal(harness.model.textAuthority.pendingIntentStatus, 'predicted');
  return commands;
}

test('a fresh file open is refused during an edit and reopening retains the admitted text', async () => {
  const harness = await twoFileHarness({ readings: ['A', 'xA', 'B'] });
  const insert = await beginInsert(harness);
  const before = harness.model.textRequestId;

  assert.deepEqual(await select(harness, 1), []);
  assert.equal(harness.model.activeBufferId, 'buffer:a');
  assert.equal(harness.model.textRequestId, before);
  await harness.runFirst(insert);
  await harness.runFirst(await select(harness, 1));
  assert.equal(harness.model.activeBufferId, 'buffer:b');
  assert.deepEqual(await select(harness, 0), []);
  assert.equal(harness.model.textAuthority.lastReceiptId, 'receipt:insert');
  assert.equal(harness.model.textAuthority.pendingIntentStatus, 'admitted');
  assert.deepEqual(harness.model.editor.lines, ['xA']);
  assert.equal(harness.calls.open.length, 2);
  assert.equal((await harness.key('y')).length, 1);
});

test('a cached buffer cannot replace a pending edit but is available immediately after refusal', async () => {
  const harness = await twoFileHarness({
    readings: ['B', 'A'],
    editObstruction: productionTextObstruction('footprint changed'),
  });
  await harness.runFirst(await select(harness, 1));
  const insert = await beginInsert(harness);
  assert.deepEqual(await select(harness, 1), []);
  assert.equal(harness.model.activeBufferId, 'buffer:a');
  await harness.runFirst(insert);
  assert.equal(harness.model.textAuthority.pendingIntentStatus, 'obstructed');
  assert.deepEqual(await select(harness, 1), []);
  assert.equal(harness.model.activeBufferId, 'buffer:b');
});
