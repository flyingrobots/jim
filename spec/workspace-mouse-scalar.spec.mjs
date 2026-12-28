import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

const scrollDown = {
  type: 'mouse', action: 'scroll-down', button: 'none', col: 45, row: 8, shift: false, alt: false, ctrl: false,
};

async function open(destination, separator) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  const rows = Array.from({ length: 36 }, (_, index) => index === 3 ? destination : 'abcdef');
  const app = await openedHarness({ hostLines: rows.join(separator).split('\n'), productionTextSession });
  return { app, rows };
}

for (const [destination, keys, separator, column, expected] of [
  ['🦀abc', 'li', '\n', 0, 'x🦀abc'],
  ['🦀abc', 'li', '\r\n', 0, 'x🦀abc'],
  ['🦀abc', 'lli', '\r\n', 2, '🦀xabc'],
  ['🦀', 'A', '\r\n', 2, '🦀x'],
  ['', 'A', '\r\n', 0, 'x'],
  ['a🦀', '$', '\r\n', 1, 'a'],
]) {
  test(`wheel then x after ${keys} on ${JSON.stringify(destination + separator)} uses a valid edit position`, async () => {
    const { app, rows } = await open(destination, separator);
    for (const key of keys) await app.runAll(await app.key(key, { shift: key === 'A' }));
    await applyWorkspaceMessage(app, scrollDown);
    const { cursorRow, cursorCol } = app.model.editor;
    assert.equal(cursorRow, 3);
    await app.runAll(await app.key('x'));
    assert.equal(cursorCol, column);
    rows[cursorRow] = expected;
    assert.equal(app.model.textAuthority.cache.projection.text, rows.join(separator));
  });
}
