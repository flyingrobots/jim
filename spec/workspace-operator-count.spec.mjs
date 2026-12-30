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

for (const [suffix, prefix, input, remaining, register] of [
  ['d2w', '2dw', 'one two three', 'three', 'one two '],
  ['y2w', '2yw', 'one two three', 'one two three', 'one two '],
  ['2d3w', '6dw', 'a b c d e f g', 'g', 'a b c d e f '],
  ['d3l', '3dl', 'a🙂bc', 'c', 'a🙂b'],
  ['d2W', '2dW', 'a.b c! d', 'd', 'a.b c! '],
  ['d2e', '2de', 'abc def ghi', ' ghi', 'abc def'],
  ['d2E', '2dE', 'a.b c! d', ' d', 'a.b c!'],
  ['d2iw', '2diw', 'one two three', 'two three', 'one '],
  ['d2d', '2dd', 'abc\ndef\nghi', 'ghi', 'abc\ndef'],
  ['d10l', '10dl', '0123456789ab', 'ab', '0123456789'],
]) {
  test(`browser ${suffix} and ${prefix} apply the same range`, async () => {
    for (const chord of [suffix, prefix]) {
      const editor = await applyKeys(input.split('\n'), chord);
      assert.equal(editor.lines.join('\n'), remaining, chord);
      assert.equal(editor.register.text, register, chord);
      assert.equal(editor.pendingVimKeys, undefined);
    }
  });
}

for (const chord of ['2dw', 'd2w', '2d1w']) {
  test(`dot replays ${chord} at the new cursor with its original keys`, async () => {
    const editor = await applyKeys(['one two three four five'], chord + '.');
    assert.deepEqual(editor.lines, ['five']);
    assert.equal(editor.register.text, 'three four ');
    assert.deepEqual(editor.lastVimEdit.keys, [...chord]);
  });
}

test('the target count remains pending and multiplies the operator count in either parser', async () => {
  const { parseVimChordSyntax, parseVimChordTokens } = await importDist('app', 'workspace', 'vim-chord-syntax.js');
  for (const keys of ['"a2d3', '"a2d30', '"a2d30i', '"a2d30iw']) {
    const parsed = parseVimChordSyntax([...keys]);
    assert.equal(parsed.kind, keys.endsWith('w') ? 'complete' : 'pending');
    assert.equal(parsed.count, keys.endsWith('3') ? 6 : 60);
    assert.equal(parsed.register, 'a');
    assert.equal(parsed.operator, 'delete');
    assert.deepEqual(parseVimChordTokens(parsed.tokens), parsed);
  }
  assert.equal(parseVimChordSyntax([...'d0']).motion, 'lineStart');
  assert.equal(parseVimChordSyntax([...'d2ww']).kind, 'invalid');
});

test('overflowing counts refuse the whole chord without editing or moving', async () => {
  const { parseVimChordSyntax } = await importDist('app', 'workspace', 'vim-chord-syntax.js');
  for (const chord of ['9007199254740992dw', 'd9007199254740992w', '9007199254740991d2w']) {
    assert.equal(parseVimChordSyntax([...chord]).kind, 'invalid');
    const editor = await applyKeys(['one two three'], chord);
    assert.deepEqual(editor.lines, ['one two three']);
    assert.equal(editor.cursorCol, 0);
    assert.equal(editor.pendingVimKeys, undefined);
  }
});

test('combined counts multiply once per replay', async () => {
  const editor = await applyKeys(['a b c d e f g h i j k l m'], '2d3w.');
  assert.deepEqual(editor.lines, ['m']);
  assert.equal(editor.register.text, 'g h i j k l ');
  assert.deepEqual(editor.lastVimEdit.keys, [...'2d3w']);
});

test('counted register targets and motion prefixes consume only the pending chord', async () => {
  const { parseVimChordSyntax } = await importDist('app', 'workspace', 'vim-chord-syntax.js');
  assert.equal(parseVimChordSyntax([...'d2g']).kind, 'pending');
  assert.equal(parseVimChordSyntax([...'d2gx']).kind, 'invalid');
  const editor = await applyKeys(['one', 'two', 'three'], '"ay2gg');
  assert.equal(editor.registers.a.text, 'one\ntwo');
  assert.deepEqual(editor.lines, ['one', 'two', 'three']);
});

for (const chord of ['>>', '<<', '==', '!!', '3>>', '>3>', '"a>>']) {
  test(`${chord} completes without an edit because Jim has no such line operation`, async () => {
    const pending = await applyKeys(['  one', 'two', 'three'], 'x' + chord.slice(0, -1));
    assert.deepEqual(pending.pendingVimKeys, [...chord.slice(0, -1)]);

    const editor = await applyKeys(['  one', 'two', 'three'], 'x' + chord);
    assert.deepEqual(editor.lines, [' one', 'two', 'three']);
    assert.equal(editor.mode, 'normal');
    assert.deepEqual([editor.cursorRow, editor.cursorCol], [0, 0]);
    assert.equal(editor.pendingVimKeys, undefined);
    assert.equal(editor.register.text, ' ');
    assert.equal(editor.registers.a, undefined);
    assert.deepEqual(editor.lastVimEdit.keys, ['x']);

    const repeated = await applyKeys(['  one', 'two', 'three'], 'x' + chord + '.');
    assert.deepEqual(repeated.lines, ['one', 'two', 'three']);
  });
}

test('the largest safe target count stops at the editable line boundary', async () => {
  const editor = await applyKeys(['abc', 'def'], 'd9007199254740991l');
  assert.deepEqual(editor.lines, ['', 'def']);
  assert.equal(editor.register.text, 'abc');
});
