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

for (const [keys, text] of [
  [['d', '$', 'p'], 'abc'],
  [['c', '$', 'escape', 'p'], 'abc'],
  [['d', '$', 'p'], 'é🙂'],
]) {
  test(`browser ${keys.join(' ')} preserves one CRLF after ${text}`, async () => {
    const lines = [text + '\r', 'def'];
    const editor = await applyKeys(lines, keys);
    assert.equal(editor.register.text, text);
    assert.deepEqual(editor.lines, lines);
  });
}

test('browser y$ excludes the CRLF pair and includes the final scalar', async () => {
  const editor = await applyKeys(['a🙂\r', 'def'], 'y$');
  assert.equal(editor.register.text, 'a🙂');
});

test('browser 2$ stops on the last editable scalar of the second row', async () => {
  const editor = await applyKeys(['abc\r', 'é🙂\r', 'def'], '2$');
  assert.equal(editor.cursorRow, 1);
  assert.equal(editor.cursorCol, 1);
});

test('browser 2d$ retains only separators inside the deleted text in the register', async () => {
  const editor = await applyKeys(['abc\r', 'é🙂\r', 'def'], '2d$');
  assert.equal(editor.register.text, 'abc\r\né🙂');
  assert.deepEqual(editor.lines, ['\r', 'def']);
});

for (const [lines, count, row, column, end] of [
  [['\r', 'def'], 1, 0, 0, 0],
  [['', 'def'], 1, 0, 0, 0],
  [[''], 1, 0, 0, 0],
  [['a\r', '\r', 'def'], 2, 1, 0, 3],
  [['a\r', 'b🙂'], 9, 1, 1, 6],
  [['abc\r'], 1, 0, 3, 4],
]) {
  test(`lineEnd with count ${count} on ${JSON.stringify(lines)} separates cursor and exclusive end`, async () => {
    const { resolveVimMotion } = await importDist('app', 'workspace', 'vim-motion-resolver.js');
    const editor = { lines, cursorRow: 0, cursorCol: 0 };
    const motion = resolveVimMotion({ editor, motion: 'lineEnd', count });
    assert.deepEqual(motion.cursorAfter, { row, column });
    assert.deepEqual(motion.target, { start: 0, end });
  });
}
