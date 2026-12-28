import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function open(hostLines) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  return openedHarness({ hostLines, productionTextSession });
}

async function keys(app, sequence) {
  for (const key of sequence) await app.runAll(await app.key(key));
}

test('a refused named deletion preserves the yank and previous dot command', async () => {
  const app = await open(['zabc def']);
  await keys(app, 'x"aylw');
  const previous = app.model.editor;
  assert.equal(previous.register.text, 'a');
  assert.deepEqual(previous.lastVimEdit.keys, ['x']);
  const session = app.productionTextSession;
  const remove = session.deleteRange;
  session.deleteRange = async () => productionTextObstruction('refused');
  await keys(app, '"adi');
  const [command] = await app.key('w');
  const refused = await command();
  assert.equal(refused.result.kind, 'obstructed');
  await applyWorkspaceMessage(app, refused);
  assert.equal(app.model.textAuthority.pendingVimState, undefined);
  assert.deepEqual(app.model.editor.lines, ['abc def']);
  assert.deepEqual(app.model.editor.register, previous.register);
  assert.deepEqual(app.model.editor.registers, previous.registers);
  assert.deepEqual(app.model.editor.lastVimEdit, previous.lastVimEdit);
  session.deleteRange = remove;
  await keys(app, '.');
  assert.deepEqual(app.model.editor.lines, ['abc ef']);
  await keys(app, '"ap');
  assert.deepEqual(app.model.editor.lines, ['abc eaf']);
});

test('a refused diw leaves the unnamed yank available for put', async () => {
  const app = await open(['abc def']);
  await keys(app, 'ylwdi');
  app.productionTextSession.deleteRange = async () => productionTextObstruction('refused');
  const [command] = await app.key('w');
  await applyWorkspaceMessage(app, await command());
  await keys(app, 'p');
  assert.deepEqual(app.model.editor.lines, ['abc daef']);
});

for (const recover of [false, true]) {
  test(`Vim state waits for admission${recover ? ' even when the first reading fails' : ''}`, async () => {
    const app = await open(['abc def']);
    await keys(app, '"aylw"adi');
    const session = app.productionTextSession;
    const observe = session.observeWindow;
    if (recover) session.observeWindow = async () => productionTextObstruction('read failed');
    const [command] = await app.key('w');
    assert.equal(app.model.editor.register.text, 'a');
    assert.equal(app.model.editor.registers.a.text, 'a');
    assert.equal(app.model.editor.lastVimEdit, undefined);
    const result = await command();
    if (recover) assert.ok(result.result.admission);
    session.observeWindow = observe;
    await applyWorkspaceMessage(app, result);
    assert.equal(app.model.textAuthority.pendingVimState, undefined);
    assert.deepEqual(app.model.editor.lines, ['abc ']);
    assert.equal(app.model.editor.register.text, 'def');
    assert.equal(app.model.editor.registers.a.text, 'def');
    assert.deepEqual(app.model.editor.lastVimEdit.keys, [...'"adiw']);
  });
}
