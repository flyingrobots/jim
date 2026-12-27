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

for (const [ending, cr] of [['LF', ''], ['CRLF', '\r']]) {
  test(`Insert Delete at End joins across one ${ending} separator`, async () => {
    const editor = await applyKeys(['abc' + cr, 'def' + cr, 'ghi'], ['i', 'end', 'delete']);
    assert.deepEqual(editor.lines, ['abcdef' + cr, 'ghi']);
    assert.equal(editor.cursorRow, 0);
    assert.equal(editor.cursorCol, 3);
    assert.equal(editor.mode, 'insert');
  });

  test(`normal x on an empty line preserves the ${ending} separator`, async () => {
    const editor = await applyKeys([cr, 'def'], ['x']);
    assert.deepEqual(editor.lines, [cr, 'def']);
  });
}

test('Insert Delete at the final line end leaves the document intact', async () => {
  const editor = await applyKeys(['abc'], ['i', 'end', 'delete']);
  assert.deepEqual(editor.lines, ['abc']);
  assert.equal(editor.cursorCol, 3);
});

test('Insert Delete before an astral letter removes only that scalar', async () => {
  const editor = await applyKeys(['🙂', 'def'], ['i', 'delete']);
  assert.deepEqual(editor.lines, ['', 'def']);
});
