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

for (const [keys, mode, expected] of [['2dd', 'normal', ['c']], ['2cc', 'insert', ['', 'c']]]) {
  test(`${keys} applies the same two lines to Echo and the register`, async () => {
    const editor = await applyKeys(['a', 'b', 'c'], keys);
    assert.deepEqual(editor.lines, expected);
    assert.equal(editor.register.text, 'a\nb');
    assert.equal(editor.mode, mode);
  });
}

test('a counted delete at the last line removes the preceding separator once', async () => {
  const editor = await applyKeys(['é', '🙂', 'β'], 'j2dd');
  assert.deepEqual(editor.lines, ['é']);
  assert.equal(editor.register.text, '🙂\nβ');
});

test('a single line change enters insert mode on its own replacement row', async () => {
  const editor = await applyKeys(['a', 'b', 'c'], 'cc');
  assert.deepEqual(editor.lines, ['', 'b', 'c']);
  assert.equal(editor.register.text, 'a');
  assert.equal(editor.mode, 'insert');
});

test('the browser opens CRLF text and edits row two without changing terminators', async () => {
  const editor = await applyKeys(['abc\r', 'def\r', ''], 'jiZ');
  assert.equal(editor.lines.join('\n'), 'abc\r\nZdef\r\n');
});

for (const [keys, expected] of [
  [['A', 'Z'], 'abcZ\r\ndef\r\nghi\r\n'],
  [['d', 'd'], 'def\r\nghi\r\n'],
  [['j', 'i', 'backspace'], 'abcdef\r\nghi\r\n'],
  [['A', 'backspace'], 'ab\r\ndef\r\nghi\r\n'],
  [['G', 'd', 'd'], 'abc\r\ndef\r\nghi'],
]) {
  test(`browser ${keys.join(' ')} keeps CRLF pairs intact`, async () => {
    const editor = await applyKeys(['abc\r', 'def\r', 'ghi\r', ''], keys);
    assert.equal(editor.lines.join('\n'), expected);
  });
}

test('append enters insert mode before the CRLF pair', async () => {
  const editor = await applyKeys(['abc\r', 'def'], 'A');
  assert.equal(editor.cursorCol, 3);
});

for (const [keys, expected] of [['$x', 'ab'], ['lll', 'abc'], ['$iZ', 'abZc']]) {
  test(`normal ${keys} stops before a CRLF separator`, async () => {
    const editor = await applyKeys(['abc\r', 'def'], keys);
    assert.equal(editor.lines.join('\n'), expected + '\r\ndef');
    if (keys === 'lll') assert.equal(editor.cursorCol, 2);
  });
}

for (const [keys, original, expected, removed] of [
  ['cc', 'abc\ndef\nghi', 'hi\ndef\nghi', 'abc'],
  ['jcc', 'a\r\nb\r\nc', 'a\r\nhi\r\nc', 'b'],
  ['2cc', 'é\r\n🙂\r\nz', 'hi\r\nz', 'é\r\n🙂'],
  ['cc', 'abc\r\n', 'hi\r\n', 'abc'],
  ['cc', '\nnext', 'hi\nnext', ''],
  ['j2cc', 'a\r\nb\r\nc', 'a\r\nhi', 'b\r\nc'],
  ['jcc', 'a\nb', 'a\nhi', 'b'],
]) {
  test(`${keys} replaces the selected rows in ${JSON.stringify(original)}`, async () => {
    const editor = await applyKeys(original.split('\n'), [...keys, 'h', 'i', 'escape']);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.register.text, removed);
    assert.equal(editor.mode, 'normal');
  });
}
