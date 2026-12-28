import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function insertAt(text, keys) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  const app = await openedHarness({ hostLines: text.split('\n'), productionTextSession });
  for (const key of keys) await app.runAll(await app.key(key, { shift: key !== key.toLowerCase() }));
  return app;
}

for (const [text, keys, expected] of [
  ['abc\r\ndef', 'i', '\r\n🙂abc\r\ndef'],
  ['abc\r\ndef\r\nghi', 'jli', 'abc\r\nd\r\n🙂ef\r\nghi'],
  ['abc\r\ndef', 'GA', 'abc\r\ndef\r\n🙂'],
  ['abc\r\n', 'Gi', 'abc\r\n\r\n🙂'],
  ['abc\r\ndef\nghi', 'ji', 'abc\r\n\n🙂def\nghi'],
  ['abc\ndef', 'i', '\n🙂abc\ndef'],
  ['abc', 'A', 'abc\n🙂'],
]) {
  test(`Insert Enter after ${keys} uses the local separator in ${JSON.stringify(text)}`, async () => {
    const app = await insertAt(text, keys);
    const row = app.model.editor.cursorRow;
    await app.runAll(await app.key('enter'));
    assert.equal(app.model.textAuthority.cache.projection.text, expected.replace('🙂', ''));
    assert.equal(app.model.editor.cursorRow, row + 1);
    assert.equal(app.model.editor.cursorCol, 0);
    await app.runAll(await app.key('🙂'));
    assert.equal(app.model.textAuthority.cache.projection.text, expected);
  });
}

test('literal committed line feeds remain unchanged in a CRLF document', async () => {
  const { CommittedText } = await importDist('app', 'workspace', 'committed-text.js');
  const app = await insertAt('abc\r\ndef', 'i');
  const literal = '\nenter\r\n🙂\n';
  const [pending, commands] = app.runtime.update(new CommittedText(literal), app.model);
  app.setModel(pending);
  await app.runAll(commands);
  assert.equal(app.model.textAuthority.cache.projection.text, literal + 'abc\r\ndef');
});

for (const separator of ['\n', '\r\n']) {
  test(`Insert Right crosses ${JSON.stringify(separator)} and steps over the next scalar`, async () => {
    const app = await insertAt('abc' + separator + '🙂ef', 'A');
    await app.runAll(await app.key('right'));
    assert.equal(app.model.editor.cursorRow, 1);
    assert.equal(app.model.editor.cursorCol, 0);
    await app.runAll(await app.key('right'));
    assert.equal(app.model.editor.cursorCol, 2);
    await app.runAll(await app.key('x'));
    assert.equal(app.model.textAuthority.cache.projection.text, 'abc' + separator + '🙂xef');
  });
}
