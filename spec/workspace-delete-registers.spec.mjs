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

for (const separator of ['\n', '\r\n']) {
  for (const [keys, rows, expected, removed] of [
    ['jdd', ['abc', 'def', ''], ['abc', ''], ['def']],
    ['j2dd', ['abc', 'def', 'ghi', ''], ['abc', ''], ['def', 'ghi']],
    ['jdd', ['abc', '', ''], ['abc', ''], ['']],
    ['Gdd', ['abc', ''], ['abc'], ['']],
    ['jdd', ['abc', 'def'], ['abc'], ['def']],
  ]) {
    const text = rows.join(separator);
    test(`${keys} consumes one separator per deleted row in ${JSON.stringify(text)}`, async () => {
      const { editor, edits } = await runKeys(text, keys);
      assert.deepEqual(edits, [expected.join(separator)]);
      assert.equal(editor.register.text, removed.join(separator));
      assert.equal(editor.register.lineSeparator, separator);
    });
  }
}

test('a put after a black-hole deletion still uses the earlier yank', async () => {
  const { editor, edits } = await runKeys('abc', 'yll"_xp');
  assert.deepEqual(edits, ['ac', 'aca']);
  assert.equal(editor.register.text, 'a');
  assert.equal(editor.registers._, undefined);
});

for (const [keys, expected, mode] of [
  ['x', 'ac\r\ndef', 'normal'],
  ['dd', 'def', 'normal'],
  ['cc', '\r\ndef', 'insert'],
  ['yy', 'abc\r\ndef', 'normal'],
]) {
  test(`black-hole ${keys} preserves both named and unnamed registers`, async () => {
    const { editor } = await runKeys('abc\r\ndef', '"ayll"_' + keys);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.mode, mode);
    assert.equal(editor.register.text, 'a');
    assert.deepEqual(editor.registers, { a: editor.register, '"': editor.register });
  });
}

test('black-hole deletion leaves an initially empty register empty', async () => {
  const { editor, edits } = await runKeys('abc', '"_x');
  assert.deepEqual(edits, ['bc']);
  assert.equal(editor.register, undefined);
  assert.equal(editor.registers, undefined);
});

test('a plain put after a named put uses the most recent unnamed yank', async () => {
  const { editor, edits } = await runKeys('abc\ndef\nghi', '"ayyjyy"app');
  assert.deepEqual(edits, ['abc\ndef\nabc\nghi', 'abc\ndef\nabc\ndef\nghi']);
  assert.equal(editor.registers.a.text, 'abc');
  assert.equal(editor.register.text, 'def');
  assert.deepEqual(editor.register, editor.registers['"']);
});

test('dot repeats a counted named put before the cursor without changing the unnamed register', async () => {
  const { editor, edits } = await runKeys('a\r\nb', '"ayyjyy"a2P.');
  assert.deepEqual(edits, ['a\r\na\r\na\r\nb', 'a\r\na\r\na\r\na\r\na\r\nb']);
  assert.equal(editor.registers.a.text, 'a');
  assert.equal(editor.register.text, 'b');
  assert.deepEqual(editor.register, editor.registers['"']);
});

test('a named character put leaves the unnamed Unicode scalar available to p', async () => {
  const { editor, edits } = await runKeys('a🙂z', '"ayllyl"app');
  assert.deepEqual(edits, ['a🙂az', 'a🙂a🙂z']);
  assert.equal(editor.registers.a.text, 'a');
  assert.equal(editor.register.text, '🙂');
});

test('a blocked dh leaves the previous yank available to put', async () => {
  const { editor, edits } = await runKeys('abc', 'yldhp');
  assert.deepEqual(edits, ['aabc']);
  assert.equal(editor.register.text, 'a');
});

test('a blocked named delete preserves the register and the last admitted edit', async () => {
  const { editor, edits } = await runKeys('zabc', 'x"ayl"adh');
  assert.deepEqual(edits, ['abc']);
  assert.equal(editor.register.text, 'a');
  assert.equal(editor.registers.a.text, 'a');
  assert.equal(editor.registers['"'].text, 'a');
  assert.deepEqual(editor.lastVimEdit.keys, ['x']);
  assert.equal(editor.pendingVimKeys, undefined);
});

for (const [text, keys, expected] of [
  ['zabc', 'xdhl.', ['abc', 'ac']],
  ['zabc\r\n\r\ndef', 'xjDk.', ['abc\r\n\r\ndef', 'bc\r\n\r\ndef']],
  ['zabc\n\ndef', 'xjd$k.', ['abc\n\ndef', 'bc\n\ndef']],
]) {
  test(`dot after ${keys.slice(0, -1)} repeats x across an empty deletion`, async () => {
    const { edits } = await runKeys(text, keys);
    assert.deepEqual(edits, expected);
  });
}

for (const [keys, text, expected, removed, mode] of [
  ['ld%', '(🦀)', ')', '(🦀', 'normal'],
  ['lc%', '(🦀) next', ') next', '(🦀', 'insert'],
  ['2ld%', 'é[🙂]\r\nz', 'é]\r\nz', '[🙂', 'normal'],
  ['jd%', '(\r\n🦀)', ')', '(\r\n🦀', 'normal'],
  ['d%', '(🦀) next', ' next', '(🦀)', 'normal'],
  ['$d%', '(🦀)', '', '(🦀)', 'normal'],
]) {
  test(`browser ${keys} includes both scalar endpoints in ${JSON.stringify(text)}`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.register.text, removed);
    assert.equal(editor.mode, mode);
  });
}

test('put after a blocked yank uses the previous unnamed register', async () => {
  const { editor, edits } = await runKeys('abc', 'ylyhp');
  assert.deepEqual(edits, ['aabc']);
  assert.equal(editor.register.text, 'a');
});

test('blocked named yank leaves distinct named and unnamed registers intact', async () => {
  const { editor, edits } = await runKeys('abc', '"ayllyl0"ayh');
  assert.deepEqual(edits, []);
  assert.equal(editor.registers.a.text, 'a');
  assert.equal(editor.registers['"'].text, 'b');
  assert.equal(editor.register.text, 'b');
  assert.equal(editor.pendingVimKeys, undefined);
});

test('a linewise yank still captures an empty final row', async () => {
  const { editor, edits } = await runKeys('abc\n', 'yljyy');
  assert.deepEqual(edits, []);
  assert.equal(editor.register.kind, 'line');
  assert.equal(editor.register.text, '');
});

for (const [keys, text, copied, row, column] of [
  ['lyh', 'abc', 'a', 0, 0],
  ['lyh', '🙂bc', '🙂', 0, 0],
  ['lyiw', 'abc def', 'abc', 0, 0],
  ['lyl', 'abc', 'b', 0, 1],
  ['lyy', 'abc', 'abc', 0, 1],
  ['lyj', 'abc\ndef', 'abc\ndef', 0, 1],
  ['jlyk', 'abc\ndef', 'abc\ndef', 0, 1],
  ['jlygg', 'abc\ndef', 'abc\ndef', 0, 0],
]) {
  test(`${keys} places the yank cursor in ${JSON.stringify(text)} without editing`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, []);
    assert.equal(editor.register.text, copied);
    assert.deepEqual([editor.cursorRow, editor.cursorCol], [row, column]);
  });
}

test('a put after a backward yank uses the start of the copied text', async () => {
  const { edits } = await runKeys('abc', 'lyhp');
  assert.deepEqual(edits, ['aabc']);
});
