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

for (const [keys, text, expected, changed] of [
  ['cw', 'abc def', 'hi def', 'abc'],
  ['cw', 'a   b', 'hi   b', 'a'],
  ['cW', 'a\tb', 'hi\tb', 'a'],
  ['llcw', 'abc def', 'abhi def', 'c'],
  ['cw', 'a.b c', 'hi.b c', 'a'],
  ['cW', 'a.b c', 'hi c', 'a.b'],
  ['cw', '🙂 abc', 'hi abc', '🙂'],
  ['2cw', 'a b c', 'hi c', 'a b'],
  ['2cW', 'a.b x! c', 'hi c', 'a.b x!'],
  ['cw', '  abc', 'hiabc', '  '],
  ['cW', '\t abc', 'hiabc', '\t '],
  ['cw', 'abc\r\ndef', 'hi\r\ndef', 'abc'],
  ['cw', 'abc   ', 'hi   ', 'abc'],
]) {
  test(`browser ${keys} changes exactly ${JSON.stringify(changed)} in ${JSON.stringify(text)}`, async () => {
    const editor = await applyKeys(text.split('\n'), [...keys, 'h', 'i', 'escape']);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.register.text, changed);
    assert.equal(editor.mode, 'normal');
  });
}

test('ordinary dw still consumes the separator before the next word', async () => {
  const editor = await applyKeys(['abc def'], 'dw');
  assert.deepEqual(editor.lines, ['def']);
  assert.equal(editor.register.text, 'abc ');
});
