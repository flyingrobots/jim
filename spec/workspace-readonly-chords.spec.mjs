import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

const rows = ['alpha beta', 'bravo', 'charlie'];

async function open() {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const edits = [];
  const host = createEchoWasmHost(echo, (_, text) => edits.push(text));
  const productionTextSession = createWorkspaceProductionTextSession(host);
  const app = await openedHarness({ hostLines: rows, productionTextSession, readOnly: true });
  assert.equal(app.model.editor.readOnly, true);
  return { app, edits };
}

async function type(app, keys) {
  for (const key of keys) await app.runAll(await app.key(key, { shift: key !== key.toLowerCase() }));
}

test('read-only buffers accept counted navigation, gg, and local marks', async () => {
  const { app } = await open();
  await type(app, '2j');
  assert.equal(app.model.editor.cursorRow, 2);
  await type(app, 'magg');
  assert.equal(app.model.editor.cursorRow, 0);
  await type(app, "'a");
  assert.equal(app.model.editor.cursorRow, 2);
});

test('read-only buffers support unnamed, counted named and text-object yanks', async () => {
  const { app, edits } = await open();
  await type(app, 'yy');
  assert.equal(app.model.editor.register.text, 'alpha beta');
  await type(app, '"a2yy');
  assert.equal(app.model.editor.registers.a.text, 'alpha beta\nbravo');
  await type(app, 'yiw');
  assert.equal(app.model.editor.register.text, 'alpha');
  assert.deepEqual(edits, []);
});

test('read-only edits decline cleanly, including repeat, without retaining a count', async () => {
  const { app, edits } = await open();
  await type(app, 'yy');
  const lastVimEdit = { keys: ['x'], description: 'delete character' };
  app.setModel({ ...app.model, editor: { ...app.model.editor, lastVimEdit } });
  const before = app.model.editor;
  for (const keys of ['i', 'I', 'a', 'A', 'o', 'O', 'cc', 'ciw', 'C', 'dd', 'D', 'dw', 'p', 'P', 'J', 'gUw', '.', '2x']) {
    await type(app, keys);
    const editor = app.model.editor;
    assert.equal(editor.mode, 'normal', keys);
    assert.equal(editor.pendingVimKeys, undefined, keys);
    assert.equal(editor.pendingNormal, undefined, keys);
    assert.deepEqual(editor.register, before.register, keys);
    assert.deepEqual(editor.lines, rows, keys);
    assert.equal(editor.dirty, false, keys);
  }
  await type(app, 'j');
  assert.equal(app.model.editor.cursorRow, 1);
  assert.deepEqual(edits, []);
});

test('the editor rejects dot-repeat before attempting to replay an existing change', async () => {
  const { updateNormalMode } = await importDist('app', 'workspace', 'editor-editing.js');
  const { app } = await open();
  const lastVimEdit = { keys: ['x'], description: 'delete character' };
  const editor = { ...app.model.editor, lastVimEdit };
  const dot = { key: '.', ctrl: false, alt: false, shift: false };
  const writable = updateNormalMode({ ...editor, readOnly: false }, dot, 80, 24);
  assert.equal(writable.lines[0], 'lpha beta');
  const protectedEditor = updateNormalMode(editor, dot, 80, 24);
  assert.equal(protectedEditor.lines, editor.lines);
  assert.equal(protectedEditor.lastVimEdit, lastVimEdit);
  assert.equal(protectedEditor.mode, 'normal');
});
