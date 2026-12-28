import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function deleteScalars(text, keys) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const edits = [];
  const host = createEchoWasmHost(echo, (_, result) => edits.push(result));
  const productionTextSession = createWorkspaceProductionTextSession(host);
  const harness = await openedHarness({ hostLines: text.split('\n'), productionTextSession });
  for (const key of keys) {
    await harness.runAll(await harness.key(key));
  }
  return { editor: harness.model.editor, edits };
}

for (const [title, text, keys, expected, removed, start] of [
  ['one astral scalar', '😀x', 'x', 'x', '😀', 0],
  ['mixed scalar widths', '😀é🙂z', '3x', 'z', '😀é🙂', 0],
  ['final scalar', 'é🙂', '$x', 'é', '🙂', 1],
  ['count beyond the final scalar', 'x🙃', 'l9x', 'x', '🙃', 1],
  ['count before CRLF', 'α\r\n🙂b\r\nz', 'j9x', 'α\r\n\r\nz', '🙂b', 3],
]) {
  test(`normal ${keys} deletes ${title} with the same range in Echo and the register`, async () => {
    const { editor, edits } = await deleteScalars(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.lines.join('\n'), expected);
    assert.equal(editor.register.text, removed);
    assert.equal(editor.register.source.rangeStart, start);
    assert.equal(editor.register.source.rangeEnd, start + removed.length);
  });
}
