import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function putLines(text, keys) {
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

for (const [title, text, keys, expected, copied] of [
  ['after EOF', 'a\r\nb', 'yyGp', 'a\r\nb\r\na', 'a'],
  ['before the first line', 'a\r\nb', 'yyP', 'a\r\na\r\nb', 'a'],
  ['from an unterminated line', 'a\r\nb', 'Gyyp', 'a\r\nb\r\nb', 'b'],
  ['counted Unicode rows', 'é\r\n🙂\r\nz', '2yyGp', 'é\r\n🙂\r\nz\r\né\r\n🙂', 'é\r\n🙂'],
  ['whole document', 'a\r\nb', '2yyGp', 'a\r\nb\r\na\r\nb', 'a\r\nb'],
  ['with LF', 'a\nb', 'yyGp', 'a\nb\na', 'a'],
]) {
  test('linewise put preserves the separator ' + title, async () => {
    const { editor, edits } = await putLines(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.register.text, copied);
  });
}

for (const [keys, remaining, copied] of [['ddP', 'b', 'a'], ['Gddp', 'a', 'b']]) {
  test(keys + ' restores CRLF when deleting the only separator', async () => {
    const text = 'a\r\nb';
    const { editor, edits } = await putLines(text, keys);
    assert.deepEqual(edits, [remaining, text]);
    assert.equal(editor.lines.join('\n'), text);
    assert.equal(editor.register.text, copied);
  });
}

for (const [text, keys, expected, copied] of [
  ['abc', 'yy3p', 'abc\nabc\nabc\nabc', 'abc'],
  ['a\r\nb', 'yyG3P', 'a\r\na\r\na\r\na\r\nb', 'a'],
  ['a\r\nb', 'yyG2p', 'a\r\nb\r\na\r\na', 'a'],
  ['🙂b', 'x3p', 'b🙂🙂🙂', '🙂'],
  ['🙂b', 'x2P', '🙂🙂b', '🙂'],
]) {
  test(`counted ${keys} inserts the complete payload in one edit and preserves the register`, async () => {
    const { editor, edits } = await putLines(text, keys);
    assert.deepEqual(edits, keys.startsWith('x') ? ['b', expected] : [expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.register.text, copied);
  });
}

test('dot repeats a counted put without multiplying the register', async () => {
  const { editor, edits } = await putLines('a', 'yy2p.');
  assert.deepEqual(edits, ['a\na\na', 'a\na\na\na\na']);
  assert.equal(editor.register.text, 'a');
});

test('a count too large to materialize cannot submit a partial put', async () => {
  const { editor, edits } = await putLines('abc', 'yy999999999p');
  assert.deepEqual(edits, []);
  assert.deepEqual(editor.lines, ['abc']);
});

for (const command of ['D', 'C']) {
  test(command + ' copies only the editable suffix before CRLF', async () => {
    const text = 'abc\r\ndef\r\nghi';
    const { editor, edits } = await putLines(text, command === 'D' ? 'Dp' : 'C');
    assert.equal(editor.register.text, 'abc');
    assert.deepEqual(edits, command === 'D' ? ['\r\ndef\r\nghi', text] : ['\r\ndef\r\nghi']);
  });
}
