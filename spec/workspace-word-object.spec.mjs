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
  ['ldaw', 'a!!\r\nb', 'a\r\nb', '!!'],
  ['2diw', 'one::two', 'two', 'one::'],
  ['l2daw', 'a::foo  bar', 'abar', '::foo  '],
  ['l3diw', 'a::foo.!bar', 'abar', '::foo.!'],
  ['ldiw', 'a  -> b', 'a   b', '->'],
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
