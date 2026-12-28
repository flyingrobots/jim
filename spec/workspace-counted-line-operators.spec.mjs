import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function runKeys(text, keys) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const edits = [];
  const host = createEchoWasmHost(echo, (_, result) => edits.push(result));
  const productionTextSession = createWorkspaceProductionTextSession(host);
  const harness = await openedHarness({ hostLines: text.split('\n'), productionTextSession });
  for (const key of keys) {
    await harness.runAll(await harness.key(key, { shift: key !== key.toLowerCase() }));
  }
  return { editor: harness.model.editor, edits };
}

for (const [keys, text, expected, copied, separator] of [
  ['YGp', 'abc\r\ndef', 'abc\r\ndef\r\nabc', 'abc', '\r\n'],
  ['2Yp', 'a\nb\nc', 'a\na\nb\nb\nc', 'a\nb', '\n'],
  ['l2YGp', 'é🙂\r\nb\r\nc', 'é🙂\r\nb\r\nc\r\né🙂\r\nb', 'é🙂\r\nb', '\r\n'],
  ['j999999999YGp', 'a\r\nb\r\nc', 'a\r\nb\r\nc\r\nb\r\nc', 'b\r\nc', '\r\n'],
]) {
  test(`${keys} copies whole rows and restores their separator on put`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.register.text, copied);
    assert.equal(editor.register.lineSeparator, separator);
  });
}

for (const [keys, text, expected, copied, mode, column] of [
  ['2D', 'abc\ndef\nghi', '\nghi', 'abc\ndef', 'normal', 0],
  ['2C', 'abc\ndef\nghi', '\nghi', 'abc\ndef', 'insert', 0],
  ['l2D', '🙂abc\r\né\r\nz', '🙂\r\nz', 'abc\r\né', 'normal', 0],
  ['l2C', '🙂abc\r\né\r\nz', '🙂\r\nz', 'abc\r\né', 'insert', 2],
  ['jl9D', 'a\r\nbc\r\nd', 'a\r\nb', 'c\r\nd', 'normal', 0],
  ['jl9C', 'a\r\nbc\r\nd', 'a\r\nb', 'c\r\nd', 'insert', 1],
]) {
  test(`${keys} starts at the cursor and ends at the last selected content column`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.register.text, copied);
    assert.equal(editor.mode, mode);
    assert.equal(editor.cursorCol, column);
  });
}

test('dot repeats a counted D at the next row', async () => {
  const { edits } = await runKeys('a\nb\nc\nd\ne', '2Dj.');
  assert.deepEqual(edits, ['\nc\nd\ne', '\n\ne']);
});

test('dot repeats a completed counted C in Normal mode', async () => {
  const { editor, edits } = await runKeys('a\r\nb\r\nc\r\nd\r\ne', ['2', 'C', 'escape', 'j', '.']);
  assert.deepEqual(edits, ['\r\nc\r\nd\r\ne', '\r\n\r\ne']);
  assert.equal(editor.mode, 'normal');
  assert.equal(editor.cursorRow, 1);
  assert.equal(editor.cursorCol, 0);
});

for (const [change, inserted, expected] of [
  ['cc', ['h', 'i'], 'hi'],
  ['C', ['🙂'], '🙂'],
  ['c$', ['x', 'y', 'backspace'], 'x'],
  ['cc', [], ''],
]) {
  test(`dot repeats ${change} with the settled replacement ${JSON.stringify(expected)}`, async () => {
    const { editor } = await runKeys('abc\ndef\nghi', [...change, ...inserted, 'escape', 'j', '0', '.', 'j', '0', '.']);
    assert.deepEqual(editor.lines, [expected, expected, expected]);
    assert.equal(editor.mode, 'normal');
    assert.equal(editor.register.text, 'ghi');
  });
}

test('cchi Escape j dot replaces the next row and returns to Normal mode', async () => {
  const { editor, edits } = await runKeys('abc\ndef', ['c', 'c', 'h', 'i', 'escape', 'j', '.']);
  assert.deepEqual(edits, ['\ndef', 'h\ndef', 'hi\ndef', 'hi\nhi']);
  assert.deepEqual(editor.lines, ['hi', 'hi']);
  assert.equal(editor.mode, 'normal');
  assert.equal(editor.cursorRow, 1);
  assert.equal(editor.cursorCol, 1);
});

test('dot resolves a fresh text object before replaying its replacement', async () => {
  const { editor } = await runKeys('one!\nlonger!', ['c', 'i', 'w', 'x', 'escape', 'j', '.']);
  assert.deepEqual(editor.lines, ['x!', 'x!']);
  assert.equal(editor.register.text, 'longer');
});

test('dot preserves multiline replacement text', async () => {
  const { editor } = await runKeys('abc\ndef', ['c', 'c', 'a', 'enter', 'b', 'escape', 'j', '.']);
  assert.deepEqual(editor.lines, ['a', 'b', 'a', 'b']);
  assert.equal(editor.mode, 'normal');
});

test('dot repeats admitted Insert text instead of the previous deletion', async () => {
  const { editor, edits } = await runKeys('abc', ['x', 'i', 'X', 'escape', 'l', '.']);
  assert.deepEqual(edits, ['bc', 'Xbc', 'XXbc']);
  assert.equal(editor.mode, 'normal');
  assert.equal(editor.register.text, 'a');
});

for (const [command, expected] of [
  ['i', ['Xabc', 'Xdef']],
  ['a', ['aXbc', 'dXef']],
  ['I', ['Xabc', 'Xdef']],
  ['A', ['abcX', 'defX']],
  ['o', ['abc', 'X', 'def', 'X']],
  ['O', ['X', 'X', 'abc', 'def']],
]) {
  test(`dot resolves ${command} again at the new cursor`, async () => {
    const { editor } = await runKeys('abc\ndef', [command, 'X', 'escape', 'j', '0', '.']);
    assert.deepEqual(editor.lines, expected);
    assert.equal(editor.mode, 'normal');
  });
}

test('leaving Insert without editing preserves the previous deletion', async () => {
  const { edits } = await runKeys('abc', ['x', 'i', 'escape', '.']);
  assert.deepEqual(edits, ['bc', 'c']);
});

test('Insert edits outside the insertion invalidate stale repeat history', async () => {
  const { editor, edits } = await runKeys('abc', ['x', 'a', 'backspace', 'escape', '.']);
  assert.deepEqual(edits, ['bc', 'c']);
  assert.equal(editor.lastVimEdit, undefined);
});

for (const [keys, suffix, converted] of [
  ['jgUj', 'def\nghi', 'DEF\nGHI'],
  ['jguj', 'DEF\nGHI', 'def\nghi'],
  ['jg~j', 'Def\nGhi', 'dEF\ngHI'],
  ['jgUj', 'def\r\nghi', 'DEF\r\nGHI'],
]) {
  test(`${keys} keeps x inside the transformed final rows of ${JSON.stringify(suffix)}`, async () => {
    const prefix = suffix.includes('\r') ? 'abc\r\n' : 'abc\n';
    const { editor, edits } = await runKeys(prefix + suffix, keys + 'x');
    assert.deepEqual(edits, [prefix + converted, prefix + converted.slice(1)]);
    assert.equal(editor.cursorRow, 1);
    assert.equal(editor.cursorCol, 0);
  });
}

for (const command of ['dk', 'ck', 'gUk', 'Gdj', 'Gcj', 'GgUj', 'Gd9j']) {
  test(`blocked vertical motion ${command} never operates on the current line`, async () => {
    const { editor, edits } = await runKeys('one\ntwo', command);
    assert.deepEqual(edits, []);
    assert.deepEqual(editor.lines, ['one', 'two']);
    assert.equal(editor.cursorRow, command.startsWith('G') ? 1 : 0);
    assert.equal(editor.mode, 'normal');
    assert.equal(editor.pendingVimKeys, undefined);
    assert.equal(editor.lastVimEdit, undefined);
  });
}

test('blocked vertical yanks preserve the previous register at both edges', async () => {
  const { editor, edits } = await runKeys('one\ntwo', 'ylykGyj');
  assert.deepEqual(edits, []);
  assert.equal(editor.register.text, 'o');
});

test('navigation clamps and a counted vertical operator still applies when it can move', async () => {
  const { editor, edits } = await runKeys('one\ntwo\nthree', '9j9k9dj');
  assert.deepEqual(edits, ['']);
  assert.deepEqual(editor.lines, ['']);
});
