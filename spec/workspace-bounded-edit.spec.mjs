import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function open(hostLines) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  return openedHarness({ hostLines, productionTextSession });
}

test('a capped read after é recovers the full receipt range before inserting queued y', async () => {
  const app = await open(['abcd']);
  const session = app.productionTextSession;
  const observe = session.observeWindow;
  const reads = [];
  session.observeWindow = async request => {
    reads.push(request);
    if (reads.length > 1) return observe(request);
    return observe({ ...request, aperture: { ...request.aperture, maxBytes: 2 } });
  };

  await app.key('i');
  const [first] = await app.key('é');
  assert.deepEqual(await app.key('y'), []);
  const admitted = await first();
  assert.equal(admitted.result.cache.coverage, 'window');
  assert.equal(admitted.result.cache.textBasis.byteRange.endByte.value, 2);
  await applyWorkspaceMessage(app, admitted);
  assert.deepEqual(app.model.editor.lines, ['éyabcd']);
  assert.equal(reads[1].aperture.wholeEditor, true);
  assert.equal(reads[1].basisHeadId, reads[0].basisHeadId);
  assert.equal(reads[1].byteRange.endByte.value, 6);
  assert.equal(app.model.queuedInput, undefined);
});
