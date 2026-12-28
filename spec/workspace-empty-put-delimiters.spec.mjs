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

for (const [keys, text, expected] of [
  ['ddp', 'abc', 'abc'],
  ['ddP', 'abc', 'abc'],
  ['dd3p', '🙂', '🙂\n🙂\n🙂'],
  ['2dd2P', 'a\r\nb', 'a\r\nb\r\na\r\nb'],
  ['2ddp', 'a\r\nb', 'a\r\nb'],
]) {
  test(`${keys} replaces the empty document placeholder with the linewise register`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, ['', expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.cursorRow, 0);
    assert.equal(editor.cursorCol, 0);
    assert.equal(editor.register.text, text);
  });
}

for (const [keys, text, expected, removed] of [
  ['$di`', '`abc`', '``', 'abc'],
  ['$di)', '(abc)', '()', 'abc'],
  ['$hdi)', '((abc))', '(())', 'abc'],
  ['$hda]', '[[abc]]', '[]', '[abc]'],
  ['$di}', '{é🙂}', '{}', 'é🙂'],
  ['$di"', '"a\\"b"', '""', 'a\\"b'],
  ["$da'", "a 'word'", 'a ', "'word'"],
]) {
  test(`${keys} includes the closing delimiter when resolving ${text}`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.register.text, removed);
  });
}

for (const quote of ['"', "'", '`']) {
  for (const breakText of ['\n', '\r\n']) {
    const prefix = 'unmatched ' + quote + breakText;
    test('a previous unmatched quote leaves the current pair intact ' + JSON.stringify(prefix), async () => {
      const { editor, edits } = await runKeys(prefix + quote + 'abc' + quote, 'jldi' + quote);
      assert.deepEqual(edits, [prefix + quote + quote]);
      assert.equal(editor.register.text, 'abc');
    });

    const split = quote + 'abc' + breakText + 'def' + quote;
    test('quote objects cannot span rows ' + JSON.stringify(split), async () => {
      const { editor, edits } = await runKeys(split, 'ldi' + quote);
      assert.deepEqual(edits, []);
      assert.equal(editor.lines.join('\n'), split);
    });
  }
}
