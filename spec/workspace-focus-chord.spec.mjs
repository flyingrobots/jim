import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');

for (const [target, keyName, modifiers] of [['drawer', 'b', { ctrl: true }], ['command line', ':', {}], ['open drawer via Tab', 'tab', {}]]) {
  const command = target === 'command line';
  for (const prefix of ['d', '2', '"a2']) {
    test(`switching to the ${target} cancels pending ${prefix} before the next motion`, async () => {
      const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
      const hostLines = ['one two three'];
      const app = await openedHarness({ hostLines, productionTextSession });
      const cycling = keyName === 'tab';
      if (cycling) app.setModel({ ...app.model, fileDrawerOpen: true });
      for (const key of prefix) await app.runAll(await app.key(key));
      assert.deepEqual(app.model.editor.pendingVimKeys, [...prefix]);
      await app.runAll(await app.key(keyName, modifiers));
      assert.equal(app.model.commandLine.active, command);
      assert.equal(app.model.fileDrawerOpen, !command);
      assert.equal(app.model.focusPane, command ? 'editor' : 'files');
      assert.equal(app.model.editor.pendingNormal, undefined);
      assert.equal(app.model.editor.pendingVimKeys, undefined);
      await app.runAll(await app.key(cycling ? 'tab' : 'escape'));
      assert.equal(app.model.focusPane, 'editor');
      assert.equal(app.model.commandLine.active, false);
      await app.runAll(await app.key('w'));
      assert.deepEqual(app.model.editor.lines, hostLines);
      assert.equal(app.model.editor.cursorCol, 4);
      assert.equal(app.model.editor.pendingNormal, undefined);
      assert.equal(app.model.editor.pendingVimKeys, undefined);
    });
  }
}

test('clicking a file cancels the pending editor command', async () => {
  const { updateFromMouse } = await importDist('app', 'workspace', 'mouse.js');
  const viewport = await importDist('app', 'workspace', 'viewport.js');
  const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
  const app = await openedHarness({ hostLines: ['one two'], productionTextSession });
  await app.runAll(await app.key('d'));
  const row = viewport.WORKSPACE_BODY_TOP_OFFSET + viewport.FILE_SEARCH_LIST_TOP;
  const [next] = updateFromMouse(
    { type: 'mouse', action: 'press', button: 'left', col: 2, row },
    { ...app.model, fileDrawerOpen: true, fileDrawerProgress: 1 },
    { highlight: () => undefined },
  );
  assert.equal(next.focusPane, 'files');
  assert.equal(next.editor.pendingNormal, undefined);
  assert.equal(next.editor.pendingVimKeys, undefined);
});

for (const [key, resume] of [['f2', 'escape'], ['f3', 'f3'], ['?'], ['t']]) {
  test(`workspace shortcut ${key} interrupts a pending delete`, async () => {
    const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
    const hostLines = ['one two three'];
    const app = await openedHarness({ hostLines, productionTextSession });
    await app.runAll(await app.key('d'));
    await app.runAll(await app.key(key, { ctrl: key === 't' }));
    if (resume) await app.runAll(await app.key(resume));
    await app.runAll(await app.key('w'));
    assert.deepEqual(app.model.editor.lines, hostLines);
    assert.equal(app.model.editor.cursorCol, 4);
  });
}
