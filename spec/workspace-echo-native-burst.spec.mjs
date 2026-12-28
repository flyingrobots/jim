import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importDist, REPO_ROOT } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';

async function withNativeSession(filePath, hostLines, run) {
  const { createEchoTextContractHostProcess } = await importDist('adapters', 'echo-text-contract-host-process.js');
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const walDirectory = mkdtempSync(join(tmpdir(), 'jedit-burst-host-'));
  const host = createEchoTextContractHostProcess({ cwd: REPO_ROOT, walDirectory });
  try {
    const productionTextSession = createWorkspaceProductionTextSession(host);
    await run(await openedHarness({ filePath, hostLines, productionTextSession }));
  } finally {
    await host.close();
    rmSync(walDirectory, { recursive: true, force: true });
  }
}

for (const text of ['x', 'Hello Jim']) {
  test(`Ctrl-S exports ${text} once and a fresh native host imports those bytes`, async t => {
    const { loadEditorFile, saveEditorFile } = await importDist('adapters', 'editor-file.js');
    const directory = mkdtempSync(join(tmpdir(), 'jedit-burst-file-'));
    t.after(() => rmSync(directory, { recursive: true, force: true }));
    const filePath = join(directory, 'notes.md');
    await withNativeSession(filePath, [''], async app => {
      await app.key('i');
      const [first] = await app.key(text[0]);
      for (const key of text.slice(1)) assert.deepEqual(await app.key(key), []);
      assert.deepEqual(await app.key('s', { ctrl: true }), []);
      assert.deepEqual(app.savedFiles, []);
      await applyWorkspaceMessage(app, await first());
      assert.deepEqual(app.model.editor.lines, [text]);
      assert.deepEqual(app.savedFiles, [{ filePath, lines: [text] }]);
      saveEditorFile(filePath, app.savedFiles[0].lines);
    });
    assert.deepEqual(readFileSync(filePath), Buffer.from(text));
    await withNativeSession(filePath, loadEditorFile(filePath).lines, async app => {
      assert.deepEqual(app.model.editor.lines, [text]);
    });
  });
}

for (const save of ['Ctrl-S', ':w']) {
  test(`a fresh ${save} after a refused edit exports only the admitted head`, async () => {
    const filePath = '/repo/notes.md';
    await withNativeSession(filePath, ['abc'], async app => {
      await app.key('i');
      await app.runAll(await app.key('x'));
      const admitted = app.model.textAuthority.cache.textBasis;
      app.productionTextSession.insertText = async () => productionTextObstruction('refused');
      const [pending] = await app.key('y');
      assert.deepEqual(await app.key('s', { ctrl: true }), []);
      await applyWorkspaceMessage(app, await pending());
      assert.equal(app.model.textAuthority.pendingIntentStatus, 'obstructed');
      assert.deepEqual(app.model.editor.lines, ['xabc']);
      assert.equal(app.model.editor.dirty, true);
      assert.deepEqual(app.savedFiles, []);

      if (save === 'Ctrl-S') {
        await app.runAll(await app.key('s', { ctrl: true }));
      } else {
        for (const key of ['escape', ':', 'w', 'enter']) await app.runAll(await app.key(key));
      }
      assert.deepEqual(app.savedFiles, [{ filePath, lines: ['xabc'] }]);
      assert.deepEqual(app.model.textAuthority.cache.textBasis, admitted);
      assert.equal(app.model.editor.dirty, false);
    });
  });
}
