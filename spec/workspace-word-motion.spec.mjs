import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function applyKeys(hostLines, keys) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  const harness = await openedHarness({ hostLines, productionTextSession });
  for (const key of keys) {
    await harness.runAll(await harness.key(key, { shift: key.length === 1 && key !== key.toLowerCase() }));
  }
  return harness.model.editor;
}

for (const [keys, text, column] of [
  ['W', 'abc', 2], ['2W', 'abc 🙂', 4],
  ['ee', 'abc def', 6], ['EE', 'abc def', 6],
  ['2e', 'abc def', 6], ['2E', 'abc def', 6],
  ['e', '🙂 def', 5], ['E', '🙂 def', 5],
  ['e', 'a.b', 1], ['E', 'a.b', 2],
  ['3e', 'abc 🙂', 4], ['3E', 'abc 🙂', 4],
]) {
  test(`browser ${keys} on ${text} stops on the destination scalar`, async () => {
    const editor = await applyKeys([text], keys);
    assert.deepEqual(editor.lines, [text]);
    assert.equal(editor.cursorCol, column);
  });
}

for (const [keys, text, left] of [
  ['dW', 'abc', ''], ['2dW', 'abc def', ''], ['dW', 'a🙂', ''],
  ['ede', 'abc def', 'ab'], ['EdE', 'abc def', 'ab'],
  ['2de', 'abc 🙂', ''], ['2dE', 'abc 🙂', ''],
  ['de', '🙂 def', ''], ['dE', '🙂 def', ''],
]) {
  test(`browser ${keys} on ${text} includes the complete final scalar`, async () => {
    const editor = await applyKeys([text], keys);
    assert.deepEqual(editor.lines, [left]);
    assert.equal(editor.register.text, text.slice(left.length));
  });
}
