import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function joinLines(text, keys) {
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

for (const [keys, text, expected, cursor] of [
  ['3J', 'abc\ndef\nghi', 'abc def ghi', 7],
  ['3gJ', 'abc\ndef\nghi', 'abcdefghi', 6],
  ['j3J', 'a\r\né  \r\n  🙂  \r\n  z\r\nend', 'a\r\né 🙂 z\r\nend', 4],
  ['3gJ', 'a \r\n b\r\n c\r\nd', 'a  b c\r\nd', 4],
  ['999999999J', 'a\n\nb\nc', 'a b c', 3],
  ['gJ', 'a\r\nb\r\nc', 'ab\r\nc', 1],
]) {
  test(`${keys} joins the selected rows in one Echo edit on ${JSON.stringify(text)}`, async () => {
    const { editor, edits } = await joinLines(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.cursorCol, cursor);
  });
}

test('dot repeats the original join count in a second Echo edit', async () => {
  const { editor, edits } = await joinLines('a\nb\nc\nd\ne\nf', '3J.');
  assert.deepEqual(edits, ['a b c\nd\ne\nf', 'a b c d e\nf']);
  assert.deepEqual(editor.lines, ['a b c d e', 'f']);
});
