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

for (const [keys, lines, remaining, register, mode] of [
  ['$dl', ['abc'], ['ab'], 'c', 'normal'],
  ['$cl', ['ab🙂'], ['ab'], '🙂', 'insert'],
  ['$yl', ['ab🙂'], ['ab🙂'], '🙂', 'normal'],
  ['3dl', ['abc', 'def'], ['', 'def'], 'abc', 'normal'],
  ['3dl', ['a🙂b'], [''], 'a🙂b', 'normal'],
  ['2dl', ['a🙂b'], ['b'], 'a🙂', 'normal'],
  ['9dl', ['a🙂\r', 'def'], ['\r', 'def'], 'a🙂', 'normal'],
  ['9yl', ['a🙂\r', 'def'], ['a🙂\r', 'def'], 'a🙂', 'normal'],
  ['9dl', ['abc\r'], [''], 'abc\r', 'normal'],
]) {
  test(`browser ${keys} on ${JSON.stringify(lines)} consumes only editable scalars`, async () => {
    const editor = await applyKeys(lines, keys);
    assert.deepEqual(editor.lines, remaining);
    assert.equal(editor.register.text, register);
    assert.equal(editor.mode, mode);
  });
}

for (const [lines, cursor, end] of [
  [['abc'], 2, 3],
  [['a🙂\r', 'def'], 1, 3],
  [['\r', 'def'], 0, 0],
  [['', 'def'], 0, 0],
]) {
  test(`counted l separates navigation and operator limits on ${JSON.stringify(lines)}`, async () => {
    const { resolveVimMotion } = await importDist('app', 'workspace', 'vim-motion-resolver.js');
    const editor = { lines, cursorRow: 0, cursorCol: 0 };
    const motion = resolveVimMotion({ editor, motion: 'charRight', count: 9 });
    assert.deepEqual(motion.cursorAfter, { row: 0, column: cursor });
    assert.deepEqual(motion.target, { start: 0, end });
    const moved = await applyKeys(lines, '9l');
    assert.equal(moved.cursorCol, cursor);
    assert.equal(moved.cursorRow, 0);
  });
}
