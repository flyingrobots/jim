import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');

for (const prefix of ['d', '2', '"a2']) {
  test(`leaving the editor cancels pending ${prefix} before the next motion`, async () => {
    const productionTextSession = createWorkspaceProductionTextSession(createWebEchoHost());
    const hostLines = ['one two three'];
    const app = await openedHarness({ hostLines, productionTextSession });
    for (const key of prefix) await app.runAll(await app.key(key));
    assert.deepEqual(app.model.editor.pendingVimKeys, [...prefix]);
    await app.runAll(await app.key('b', { ctrl: true }));
    assert.equal(app.model.focusPane, 'files');
    await app.runAll(await app.key('escape'));
    assert.equal(app.model.focusPane, 'editor');
    await app.runAll(await app.key('w'));
    assert.deepEqual(app.model.editor.lines, hostLines);
    assert.equal(app.model.editor.cursorCol, 4);
    assert.equal(app.model.editor.pendingNormal, undefined);
    assert.equal(app.model.editor.pendingVimKeys, undefined);
  });
}
