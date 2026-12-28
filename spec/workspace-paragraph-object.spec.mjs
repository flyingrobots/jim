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
  for (const [keys, before, after, removed] of [
    ['jdip', ['foo', '', 'bar'], ['foo', 'bar'], ['']],
    ['jjdip', ['a', '', '\t ', '', 'b'], ['a', 'b'], ['', '\t ', '']],
    ['dip', ['', '', 'next'], ['next'], ['', '']],
    ['Gdip', ['prev', ''], ['prev'], ['']],
  ]) {
    const text = before.join(separator);
    test(`${keys} targets only the blank run in ${JSON.stringify(text)}`, async () => {
      const { editor, edits } = await runKeys(text, keys);
      assert.deepEqual(edits, [after.join(separator)]);
      assert.equal(editor.register.text, removed.join(separator));
    });
  }
}

// Vim counts alternating runs for ip. From a separator ap pairs each blank run with the next paragraph.
for (const [keys, after] of [
  ['jdap', 'foo\n\nnext\n\nlast'],
  ['j2dip', 'foo\n\nnext\n\nlast'],
  ['j3dip', 'foo\nnext\n\nlast'],
  ['j2dap', 'foo\n\nlast'],
]) {
  test(`${keys} expands forward from a blank run and preserves the preceding paragraph`, async () => {
    const { edits } = await runKeys('foo\n\nbar\nbaz\n\nnext\n\nlast', keys);
    assert.deepEqual(edits, [after]);
  });
}
