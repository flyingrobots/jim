import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

const document = 'abc\r\ndef\r\nghi';
for (const [keys, text, row, expected] of [
  ['o', document, 1, 'abc\r\n🙂\r\ndef\r\nghi'],
  ['O', document, 0, '🙂\r\nabc\r\ndef\r\nghi'],
  ['Go', document, 3, 'abc\r\ndef\r\nghi\r\n🙂'],
  ['GO', document, 2, 'abc\r\ndef\r\n🙂\r\nghi'],
  ['Go', 'abc\r\n', 2, 'abc\r\n\r\n🙂'],
  ['o', 'abc\ndef', 1, 'abc\n🙂\ndef'],
  ['jO', 'abc\r\ndef\nghi', 1, 'abc\r\n🙂\r\ndef\nghi'],
  ['jo', 'abc\r\ndef\nghi', 2, 'abc\r\ndef\n🙂\nghi'],
  ['O', 'abc', 0, '🙂\nabc'],
]) {
  test(`browser ${keys} preserves separators opening and typing in ${JSON.stringify(text)}`, async () => {
    const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
    const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
    const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
    const app = await openedHarness({ hostLines: text.split('\n'), productionTextSession });
    for (const key of keys) await app.runAll(await app.key(key, { shift: key !== key.toLowerCase() }));
    assert.equal(app.model.textAuthority.cache.projection.text, expected.replace('🙂', ''));
    assert.equal(app.model.editor.mode, 'insert');
    assert.equal(app.model.editor.cursorRow, row);
    assert.equal(app.model.editor.cursorCol, 0);
    await app.runAll(await app.key('🙂'));
    assert.equal(app.model.textAuthority.cache.projection.text, expected);
  });
}
