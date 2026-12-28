import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { importDist, mockEditor } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

const { updateNormalMode } = await importDist('app', 'workspace', 'editor-editing.js');
const mode = await importDist('app', 'workspace', 'editor', 'mode.js');
const { vimMotionBasisDigest } = await importDist('app', 'workspace', 'vim-motion-resolver.js');

function trackedSnapshot() {
  let joins = 0;
  const lines = new Proxy(Object.freeze(['x'.repeat(1024)]), {
    get(target, key, receiver) {
      if (key === 'join') joins++;
      return Reflect.get(target, key, receiver);
    },
  });
  return { lines, joins: () => joins };
}

test('repeated horizontal navigation does not materialize the document', () => {
  const snapshot = trackedSnapshot();
  let editor = mockEditor(mode, { lines: snapshot.lines });
  for (let i = 0; i < 100; i++) editor = updateNormalMode(editor, { key: 'l' }, 80, 24);
  assert.equal(editor.cursorCol, 100);
  assert.equal(snapshot.joins(), 0);
});

test('operator evidence reuses the digest only for immutable snapshots', () => {
  const snapshot = trackedSnapshot();
  assert.equal(vimMotionBasisDigest(snapshot.lines), vimMotionBasisDigest(snapshot.lines));
  assert.equal(snapshot.joins(), 1);
  const mutable = ['alpha'];
  const before = vimMotionBasisDigest(mutable);
  mutable[0] = 'bravo';
  assert.notEqual(vimMotionBasisDigest(mutable), before);
});

test('production edits replace frozen planning lines and invalidate digest evidence', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
  const app = await openedHarness({ hostLines: ['abc'], productionTextSession });
  const before = app.model.editor.lines;
  assert.ok(Object.isFrozen(before));
  await app.runAll(await app.key('l'));
  assert.equal(app.model.editor.lines, before);
  await app.runAll(await app.key('x'));
  const after = app.model.editor.lines;
  assert.ok(Object.isFrozen(after));
  assert.deepEqual(before, ['abc']);
  assert.deepEqual(after, ['ac']);
  assert.notEqual(vimMotionBasisDigest(before), vimMotionBasisDigest(after));
});
