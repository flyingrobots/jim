import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function open() {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  const hostLines = Array.from({ length: 30 }, () => 'abcdef');
  return openedHarness({ hostLines, productionTextSession });
}

for (const prefix of ['2', '"a2']) {
  test(`a pending G viewport read preserves ${prefix} before x on the admitted row`, async () => {
    const app = await open();
    const [read] = await app.key('G', { shift: true });
    for (const key of prefix) await app.runAll(await app.key(key));
    const { message } = await app.run(read);
    assert.equal(message.type, 'text-read-result');
    await app.runAll(await app.key('x'));
    assert.equal(app.model.editor.lines.at(-1), 'cdef');
    if (prefix.includes('a')) assert.equal(app.model.editor.registers.a.text, 'ab');
    assert.equal(app.model.editor.pendingVimKeys, undefined);
    await app.runAll(await app.key('x'));
    assert.equal(app.model.editor.lines.at(-1), 'def');
  });
}

test('changing the basis or buffer clears an unfinished operator and its register selection', async () => {
  const { workspaceModelWithTextAuthorityEditor } = await importDist('app', 'workspace', 'workspace-text-reading-cache.js');
  const app = await open();
  for (const key of '"a2d') await app.runAll(await app.key(key));
  const pending = app.model;
  assert.equal(pending.editor.pendingNormal, 'd');
  assert.deepEqual(pending.editor.pendingVimKeys, [...'"a2d']);
  const authority = pending.textAuthority;
  await app.runAll(await app.key('d'));
  assert.notEqual(authority.cache.textBasis.basisHeadId, app.model.textAuthority.cache.textBasis.basisHeadId);
  const other = { ...authority, bufferId: 'other', cache: { ...authority.cache, bufferId: 'other' } };
  for (const replacement of [app.model.textAuthority, other]) {
    const { editor } = workspaceModelWithTextAuthorityEditor(pending, replacement);
    assert.equal(editor.pendingNormal, undefined);
    assert.equal(editor.pendingVimKeys, undefined);
  }
});

test('a partial aperture preserves an operator only while the basis matches', async () => {
  const { workspaceModelWithTextAuthorityEditor } = await importDist('app', 'workspace', 'workspace-text-reading-cache.js');
  const app = await open();
  await app.runAll(await app.key('d'));
  const authority = app.model.textAuthority;
  const cache = { ...authority.cache, coverage: 'window', hasMoreAfter: true, lines: ['abcdef'], returnedLineCount: 1 };
  const same = workspaceModelWithTextAuthorityEditor(app.model, { ...authority, cache });
  assert.equal(same.editor.pendingNormal, 'd');
  assert.deepEqual(same.editor.pendingVimKeys, ['d']);
  const missing = workspaceModelWithTextAuthorityEditor(same, { ...authority, cache: { ...cache, textBasis: undefined } });
  assert.equal(missing.editor.pendingNormal, undefined);
  assert.equal(missing.editor.pendingVimKeys, undefined);
  const textBasis = { ...cache.textBasis, basisHeadId: 'head:changed' };
  const changed = workspaceModelWithTextAuthorityEditor(same, { ...authority, cache: { ...cache, textBasis } });
  assert.equal(changed.editor.pendingNormal, undefined);
  assert.equal(changed.editor.pendingVimKeys, undefined);
});
