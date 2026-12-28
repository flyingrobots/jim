import assert from 'node:assert/strict';
import test from 'node:test';
import { openFileDrawerIndex, twoFileHarness } from './workspace-echo-test-utils.mjs';

async function edit() {
  const harness = await twoFileHarness({ readings: ['A', 'xA'] });
  await openFileDrawerIndex(harness, 0);
  await harness.runFirst(await harness.key('enter'));
  harness.setModel({ ...harness.model, fileDrawerOpen: false, focusPane: 'editor' });
  await harness.key('i');
  const commands = await harness.key('x');
  assert.equal(harness.model.textAuthority.pendingIntentStatus, 'predicted');
  return { harness, commands };
}

function assertSettledPreview(model) {
  assert.equal(model.textAuthority.pendingIntentStatus, 'admitted');
  assert.ok(model.textAuthority.pendingClientSeq != null);
  assert.equal(model.textAuthority.dirty, true);
  assert.deepEqual(model.fileExplorerPreview.result, { kind: 'loaded', lines: ['xA'], truncated: false });
}

test('Files previews an observed unsaved edit even while its sequence is retained', async () => {
  const { harness, commands } = await edit();
  await harness.runFirst(commands);
  await harness.key('b', { ctrl: true });
  assertSettledPreview(harness.model);
});

test('Files replaces a pending notice after admission without changing selection', async () => {
  const { harness, commands } = await edit();
  await harness.key('b', { ctrl: true });
  const preview = harness.model.fileExplorerPreview;
  assert.equal(preview.result.kind, 'unsaved-buffer');
  await harness.runFirst(commands);
  assertSettledPreview(harness.model);
  assert.ok(harness.model.fileExplorerPreview.requestId > preview.requestId);
});

test('an admitted but unobserved head never previews its previous reading', async () => {
  const { harness, commands } = await edit();
  await harness.runFirst(commands);
  const textAuthority = { ...harness.model.textAuthority, pendingClientSeq: undefined, unobservedTextBasis: { basisHeadId: 'next' } };
  harness.setModel({ ...harness.model, textAuthority });
  await harness.key('b', { ctrl: true });
  assert.equal(harness.model.fileExplorerPreview.result.kind, 'unsaved-buffer');
});
