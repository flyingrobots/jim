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
    await harness.runAll(await harness.key(key));
  }
  return harness.model.editor;
}

for (const [keys, mode] of [['2dd', 'normal'], ['2cc', 'insert']]) {
  test(`${keys} applies the same two lines to Echo and the register`, async () => {
    const editor = await applyKeys(['a', 'b', 'c'], keys);
    assert.deepEqual(editor.lines, ['c']);
    assert.equal(editor.register.text, 'a\nb');
    assert.equal(editor.mode, mode);
  });
}

test('a counted delete at the last line removes the preceding separator once', async () => {
  const editor = await applyKeys(['é', '🙂', 'β'], 'j2dd');
  assert.deepEqual(editor.lines, ['é']);
  assert.equal(editor.register.text, '🙂\nβ');
});

test('a single line change still enters insert mode on the following line', async () => {
  const editor = await applyKeys(['a', 'b', 'c'], 'cc');
  assert.deepEqual(editor.lines, ['b', 'c']);
  assert.equal(editor.register.text, 'a');
  assert.equal(editor.mode, 'insert');
});

test('the browser opens CRLF text and edits row two without changing terminators', async () => {
  const editor = await applyKeys(['abc\r', 'def\r', ''], 'jiZ');
  assert.equal(editor.lines.join('\n'), 'abc\r\nZdef\r\n');
});
