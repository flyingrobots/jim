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

for (const [keys, text, expected, removed] of [
  ['llldiw', 'foo.bar', 'foobar', '.'],
  ['lldiw', 'a::->b', 'ab', '::->'],
  ['lldiw', 'a—🙂!b', 'ab', '—🙂!'],
  ['ldiw', 'é…𐐨', 'é𐐨', '…'],
  ['ldaw', 'a::  b', 'ab', '::  '],
  ['llldaw', 'a  !!b', 'ab', '  !!'],
  ['llldaw', 'foo   bar baz', 'foo baz', '   bar'],
  ['lllldaw', 'foo  ::bar baz', 'foobar baz', '  ::'],
  ['llldaW', 'foo  ::bar baz', 'foo baz', '  ::bar'],
  ['lll2daw', 'foo  ::bar baz', 'foobaz', '  ::bar '],
  ['lll2daW', 'foo   bar baz qux', 'foo qux', '   bar baz'],
  ['llldaw', 'foo   \nbar baz', 'foo baz', '   \nbar'],
  ['llldaw', 'foo   \r\n  bar baz', 'foo baz', '   \r\n  bar'],
  ['lll2daw', 'foo  bar\nbaz qux', 'fooqux', '  bar\nbaz '],
  ['lll2daw', 'foo  bar\r\n  baz qux', 'foo qux', '  bar\r\n  baz'],
  ['llldaw', 'foo \n\nnext', 'foo\nnext', ' \n'],
  ['ldaw', 'a!!\r\nb', 'a\r\nb', '!!'],
  ['3ld2iw', 'foo bar baz', 'foo baz', ' bar'],
  ['3ld3iw', 'foo bar baz', 'foobaz', ' bar '],
  ['d2iw', 'foo\r\n  bar baz', 'bar baz', 'foo\r\n  '],
  ['d2iw', 'foo bar baz', 'bar baz', 'foo '],
  ['d3iw', 'foo bar baz', ' baz', 'foo bar'],
  ['d2iW', 'foo.bar\t  baz q', 'baz q', 'foo.bar\t  '],
  ['d3iW', 'foo.bar  baz! q', ' q', 'foo.bar  baz!'],
  ['d2aw', 'foo bar baz', 'baz', 'foo bar '],
  ['d2aW', 'foo.bar baz! q', 'q', 'foo.bar baz! '],
  ['2diw', 'one::two', 'two', 'one::'],
  ['l2daw', 'a::foo  bar', 'abar', '::foo  '],
  ['l3diw', 'a::foo.!bar', 'abar', '::foo.!'],
  ['ldiw', 'a  -> b', 'a-> b', '  '],
  ['llldiw', 'foo   bar', 'foobar', '   '],
  ['lllldiW', 'foo \t bar', 'foobar', ' \t '],
  ['ldiw', '🙂\u2003\tβ', '🙂β', '\u2003\t'],
  ['l2diw', 'a  ->b', 'ab', '  ->'],
  ['l2diW', 'a  ->b c', 'a c', '  ->b'],
  ['l3diw', 'a   b  c d', 'ac d', '   b  '],
  ['jdiw', 'a  \n  b', 'a  \nb', '  '],
  ['ldiw', 'a  \r\n  b', 'a\r\n  b', '  '],
  ['diW', '\t \r\nb', '\r\nb', '\t '],
  ['2diw', 'one\n::two', 'two', 'one\n::'],
  ['2diw', 'one\r\n::two', 'two', 'one\r\n::'],
  ['ldiW', 'a::b c', ' c', 'a::b'],
]) {
  test(`${keys} selects a word object in ${JSON.stringify(text)}`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.register.text, removed);
  });
}

for (const separator of ['\n', '\r\n']) {
  test(`inner word on an empty row preserves the next row after ${JSON.stringify(separator)}`, async () => {
    const text = separator + 'next';
    const { editor, edits } = await runKeys(text, 'diw');
    assert.deepEqual(edits, []);
    assert.equal(editor.lines.join('\n'), text);
  });
}

for (const [keys, text] of [
  ['llldaw', 'foo   '], ['lll2daw', 'foo  bar'], ['d6iw', 'foo bar baz'], ['d6iW', 'foo bar baz'], ['d4aw', 'foo bar baz'],
]) {
  test(keys + ' preserves whitespace when the requested word is unavailable at EOF', async () => {
    const { edits } = await runKeys(text, keys);
    assert.deepEqual(edits, []);
  });
}

test('a bare carriage return cannot satisfy a second around-word step without advancing', async () => {
  const text = 'foo \rbar';
  const { editor, edits } = await runKeys(text, 'lll2daw');
  assert.deepEqual(edits, []);
  assert.equal(editor.lines.join('\n'), text);
});
