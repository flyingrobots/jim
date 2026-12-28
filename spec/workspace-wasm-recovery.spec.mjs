import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

test('after a missed read of an admitted cw, the next x inserts into the recovered WASM buffer', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const session = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  let refuseNext = false;
  const productionTextSession = {
    ...session,
    observeWindow: async request => {
      if (!refuseNext) return session.observeWindow(request);
      refuseNext = false;
      return productionTextObstruction('missed read');
    },
  };
  const app = await openedHarness({ hostLines: ['abc def'], productionTextSession });
  await app.runAll(await app.key('c'));
  refuseNext = true;
  const failed = await app.runFirst(await app.key('w'));
  assert.equal(refuseNext, false);
  assert.equal(app.model.editor.mode, 'normal');
  const messages = await Promise.all(failed.commands.map(command => command()));
  const recovered = messages.find(message => message?.type === 'text-read-result');
  assert.ok(recovered);
  await app.run(() => recovered);
  assert.deepEqual(app.model.editor.lines, [' def']);
  assert.equal(app.model.editor.mode, 'insert');
  assert.equal(app.model.textAuthority.pendingEditorMode, undefined);
  await app.runAll(await app.key('x'));
  assert.deepEqual(app.model.editor.lines, ['x def']);
});
