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

const lines = ['abc', 'def', 'ghi'];

for (const [keys, row] of [
  ['j1G', 0], ['jG', 2], ['2G', 1], ['9G', 2], ['jgg', 0], ['2gg', 1],
]) {
  test(`browser ${keys} selects row ${row + 1} without changing text`, async () => {
    const editor = await applyKeys(lines, keys);
    assert.equal(editor.cursorRow, row);
    assert.deepEqual(editor.lines, lines);
  });
}

for (const [keys, remaining, register] of [
  ['j1dG', ['ghi'], 'abc\ndef'],
  ['jdG', ['abc'], 'def\nghi'],
  ['j2dG', ['abc', 'ghi'], 'def'],
  ['1dG', ['def', 'ghi'], 'abc'],
  ['j1yG', lines, 'abc\ndef'],
]) {
  test(`browser ${keys} uses the addressed line as the inclusive operator boundary`, async () => {
    const editor = await applyKeys(lines, keys);
    assert.deepEqual(editor.lines, remaining);
    assert.equal(editor.register.text, register);
  });
}
