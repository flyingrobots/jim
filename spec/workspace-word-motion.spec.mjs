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

for (const [keys, text, remaining, register, kind] of [
  ['dw', 'abc\ndef', '\ndef', 'abc', 'char'],
  ['dW', 'a.b  \r\n  def', '\r\n  def', 'a.b  ', 'char'],
  ['dw', '🙂\r\n  def', '\r\n  def', '🙂', 'char'],
  ['dw', 'abc\n\ndef', '\n\ndef', 'abc', 'char'],
  ['dw', 'abc\n', '\n', 'abc', 'char'],
  ['dw', '  \ndef', '\ndef', '  ', 'char'],
  ['dw', '\n  abc', '  abc', '', 'line'],
  ['2dw', 'abc def\nghi', '\nghi', 'abc def', 'char'],
  ['2dW', 'a.b def\r\nghi', '\r\nghi', 'a.b def', 'char'],
  ['l2dw', 'abc\ndef\nghi', 'a\nghi', 'bc\ndef', 'char'],
  ['2dw', 'abc\ndef\nghi', 'ghi', 'abc\ndef', 'line'],
  ['2dw', 'abc\r\n\r\nghi xyz', 'ghi xyz', 'abc\r\n', 'line'],
  ['2dw', 'abc\ndef ghi', 'ghi', 'abc\ndef ', 'char'],
]) {
  test(`browser ${keys} on ${JSON.stringify(text)} respects the last word's row`, async () => {
    const editor = await applyKeys(text.split('\n'), keys);
    assert.equal(editor.lines.join('\n'), remaining);
    assert.equal(editor.register.text, register);
    assert.equal(editor.register.kind, kind);
  });
}

for (const key of ['w', 'W']) {
  test(`browser ${key} still crosses to the first word on the next line`, async () => {
    const editor = await applyKeys(['abc\r', '  def'], key);
    assert.equal(editor.cursorRow, 1);
    assert.equal(editor.cursorCol, 2);
  });
}

for (const [keys, text, column] of [
  ['w', 'café noir', 5],
  ['w', 'A𐐨b!z', 4],
  ['2w', 'e\u0301cole.α', 7],
  ['$b', 'x a𐐨b', 2],
  ['$b', 'x १२_a', 2],
  ['e', 'café noir', 3],
  ['e', 'aβ𐐨!z', 2],
  ['2e', 'café 漢字🙂', 6],
]) {
  test(`${keys} follows Unicode word boundaries in ${text}`, async () => {
    const editor = await applyKeys([text], keys);
    assert.equal(editor.cursorCol, column);
  });
}

for (const [keys, text, remaining, removed] of [
  ['dw', 'café noir', 'noir', 'café '],
  ['dw', '𐐨é_a🙂b', '🙂b', '𐐨é_a'],
  ['2dw', 'abcé Δx\r\nz', '\r\nz', 'abcé Δx'],
  ['$db', 'x a𐐨b', 'x b', 'a𐐨'],
  ['de', 'aβ𐐨!z', '!z', 'aβ𐐨'],
  ['de', 'e\u0301cole noir', ' noir', 'e\u0301cole'],
  ['cw', 'café noir', ' noir', 'café'],
]) {
  test(`${keys} retains the full Unicode register range in ${JSON.stringify(text)}`, async () => {
    const editor = await applyKeys(text.split('\n'), keys);
    assert.equal(editor.lines.join('\n'), remaining);
    assert.equal(editor.register.text, removed);
  });
}

for (const [keys, text, copied, kind] of [
  ['yw', 'abc\ndef', 'abc', 'char'],
  ['yW', 'a.b  \r\n  def', 'a.b  ', 'char'],
  ['yw', '🙂\r\n  def', '🙂', 'char'],
  ['yw', '  \ndef', '  ', 'char'],
  ['yw', '\n  def', '', 'line'],
  ['yw', 'abc def\nghi', 'abc ', 'char'],
  ['2yw', 'abc def\nghi', 'abc def', 'char'],
  ['2yW', 'a.b def\r\nghi', 'a.b def', 'char'],
  ['2yw', 'abc\ndef\nghi', 'abc\ndef', 'char'],
  ['l2yw', 'abc\r\ndef\r\nghi', 'bc\r\ndef', 'char'],
  ['2yw', 'abc\r\n\r\nghi xyz', 'abc\r\n', 'line'],
  ['2yw', 'abc\ndef ghi', 'abc\ndef ', 'char'],
]) {
  test(`browser ${keys} on ${JSON.stringify(text)} yanks the Vim word range`, async () => {
    const editor = await applyKeys(text.split('\n'), keys);
    assert.equal(editor.lines.join('\n'), text);
    assert.equal(editor.register.text, copied);
    assert.equal(editor.register.kind, kind);
  });
}

test('put after yw on the last word keeps the destination row intact', async () => {
  const editor = await applyKeys(['abc', 'def'], 'ywp');
  assert.deepEqual(editor.lines, ['aabcbc', 'def']);
});
