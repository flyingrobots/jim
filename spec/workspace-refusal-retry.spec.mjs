import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorkspaceEchoAppHarness, productionTextObstruction } from './workspace-echo-app-harness.mjs';

test('a fresh edit after refusal settles against the observed head', async () => {
  const options = { readings: ['abc', 'Yabc'], editObstruction: productionTextObstruction('refused') };
  const app = await createWorkspaceEchoAppHarness(options);
  await app.runFirst(await app.key('enter'));
  app.setModel({ ...app.model, focusPane: 'editor', fileDrawerOpen: false });
  await app.key('i');
  await app.runFirst(await app.key('x'));
  assert.equal(app.model.textAuthority.pendingIntentStatus, 'obstructed');
  assert.deepEqual(app.model.editor.lines, ['abc']);

  options.editObstruction = undefined;
  await app.runFirst(await app.key('Y'));
  assert.equal(app.calls.insert.length, 2);
  assert.equal(app.calls.insert[1].basisHeadId, app.calls.insert[0].basisHeadId);
  assert.equal(app.model.textAuthority.pendingIntentStatus, 'admitted');
  assert.equal(app.model.textAuthority.blockedByClientSeq, undefined);
  assert.deepEqual(app.model.editor.lines, ['Yabc']);
});
