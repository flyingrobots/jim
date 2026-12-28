import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function type(app, keys) {
  for (const key of keys) await app.runAll(await app.key(key, { shift: key === 'O' }));
}

async function markedFile() {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  const app = await openedHarness({ hostLines: ['abc', '  def'], productionTextSession });
  await type(app, 'jlllma');
  assert.equal(app.model.editor.marks.a.column, 3);
  await type(app, 'gg');
  return app;
}

function cursor(editor) {
  return [editor.cursorRow, editor.cursorCol];
}

test('line marks stop navigating after an admitted insertion moves the marked row', async () => {
  const app = await markedFile();
  await type(app, "'a");
  assert.deepEqual(cursor(app.model.editor), [1, 2]);
  await type(app, ['g', 'g', 'O', 'h', 'i', 'escape']);
  const before = app.model.editor;
  assert.deepEqual(before.lines, ['hi', 'abc', '  def']);
  await type(app, "'a");
  assert.deepEqual(cursor(app.model.editor), cursor(before));
  assert.equal(app.model.editor.pendingVimKeys, undefined);
  await type(app, "jjmagg'a");
  assert.deepEqual(cursor(app.model.editor), [2, 2]);
});

test('exact marks require the same text basis even for a same-length replacement', async () => {
  const app = await markedFile();
  const { applyVimChordSyntaxToEditor } = await importDist('app', 'workspace', 'vim-command-executor.js');
  const { parseVimChordSyntax } = await importDist('app', 'workspace', 'vim-chord-syntax.js');
  const jump = parseVimChordSyntax(['`', 'a']);
  assert.deepEqual(cursor(applyVimChordSyntaxToEditor(app.model.editor, jump)), [1, 3]);
  await type(app, ['x', 'i', 'z', 'escape']);
  const changed = app.model.editor;
  assert.deepEqual(changed.lines, ['zbc', '  def']);
  assert.deepEqual(cursor(applyVimChordSyntaxToEditor(changed, jump)), cursor(changed));
});
