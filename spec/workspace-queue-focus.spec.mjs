import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function openEditor() {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  return openedHarness({ hostLines: [''], productionTextSession });
}

test('pending editor input drains in order without consuming or changing file drawer input', async () => {
  const app = await openEditor();
  await app.key('i');
  const [first] = await app.key('x');
  await app.key('y');
  await app.key('z');
  await app.key('b', { ctrl: true });
  assert.equal(app.model.focusPane, 'files');
  await app.key('/');
  await app.key('a');
  assert.equal(app.model.fileSearch.input, 'a');

  await applyWorkspaceMessage(app, await first());
  assert.deepEqual(app.model.editor.lines, ['xyz']);
  assert.equal(app.model.queuedInput, undefined);
  assert.equal(app.model.focusPane, 'files');
  assert.equal(app.model.fileDrawerOpen, true);
  assert.equal(app.model.fileSearchEditing, true);
  assert.equal(app.model.fileSearch.input, 'a');
});

test('a pending editor key cannot answer a newer quit confirmation', async () => {
  const app = await openEditor();
  await app.key('i');
  const [first] = await app.key('x');
  await app.key('y');
  app.setModel({ ...app.model, quitConfirmOpen: true });
  await applyWorkspaceMessage(app, await first());
  assert.deepEqual(app.model.editor.lines, ['xy']);
  assert.equal(app.model.quitConfirmOpen, true);
});
