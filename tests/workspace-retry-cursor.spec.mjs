import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createEchoWasmHost } from '../dist/adapters/web/echo-wasm-host.js';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';
import { createJimBrowserRuntime } from '../dist/web/jim-browser-runtime.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { press, pressAll, screenText, SOURCE_PATH, startedModel } from './support/jim-runtime-driver.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function open(t, failures, content = '') {
  t.diagnostic('Replay with node --test tests/workspace-retry-cursor.spec.mjs (fixed failures=' + failures + ')');
  const fsBundle = createWebFileSystem({ [SOURCE_PATH]: { content } });
  const host = createEchoWasmHost(echo);
  let remaining = 0;
  const echoAuthority = withEchoReceiptLog({
    ...host,
    observeWindow(request) {
      if (remaining === 0) return host.observeWindow(request);
      remaining -= 1;
      return host.observeWindow({ ...request, basisHeadId: 'stale' });
    },
  });
  const deps = createWebWorkspaceDependencies({
    fsBundle, initialColumns: 120, initialRows: 30, initialWorkingDirectory: '/workspace', echoAuthority,
  });
  const runtime = createJimBrowserRuntime(deps, { fsBundle, initialFile: SOURCE_PATH });
  const model = await startedModel(runtime);
  remaining = failures;
  return { runtime, model, receipts: echoAuthority.receiptLog.entries };
}

for (const [key, inserted] of [['x', 'x'], ['é', 'é'], ['enter', '\n']]) {
  test('the next insertion follows a recovered ' + key, async (t) => {
    const { runtime, model, receipts } = await open(t, 1);
    const recovered = await pressAll(runtime, model, ['i', key]);
    assert.equal(recovered.editor.lines.join('\n'), inserted);
    const edited = await press(runtime, recovered, 'y');
    assert.equal(edited.editor.lines.join('\n'), inserted + 'y');
    assert.deepEqual(receipts().map(entry => entry.kind), ['applied', 'refused', 'applied']);
    assert.notEqual(receipts()[0].receiptId, receipts()[2].receiptId);
  });
}

test('a later key can retry the owed reading once automatic recovery fails', async (t) => {
  const { runtime, model, receipts } = await open(t, 2);
  const waiting = await pressAll(runtime, model, ['i', 'x']);
  assert.deepEqual(waiting.editor.lines, ['']);
  const recovered = await press(runtime, waiting, 'z');
  assert.deepEqual(recovered.editor.lines, ['x']);
  const edited = await press(runtime, recovered, 'y');
  assert.deepEqual(edited.editor.lines, ['xy']);
  assert.match(screenText(runtime.view(edited)).join('\n'), /1 +│ +xy *$/m);
  assert.deepEqual(receipts().map(entry => entry.kind), ['applied', 'refused', 'refused', 'applied']);
});

test('permanent read refusal leaves the last confirmed text and cursor unchanged', async (t) => {
  const { runtime, model, receipts } = await open(t, Infinity);
  const refused = await pressAll(runtime, model, ['i', 'x', 'y']);
  assert.deepEqual(refused.editor.lines, ['']);
  assert.match(screenText(runtime.view(refused)).join('\n'), /1 +│ *$/m);
  assert.deepEqual(refused.textAuthority.cache.lines, ['']);
  assert.equal(refused.editor.cursorCol, 0);
  assert.deepEqual(receipts().map(entry => entry.kind), ['applied', 'refused', 'refused', 'refused']);
});

for (const [mode, keys, left, recoveredText, admittedCol] of [
  ['insert', ['l', 'i', 'X'], 'left', 'aXbc', 2],
  ['normal', ['l', 'x'], 'h', 'ac', 1],
]) {
  test(mode + ' navigation retries the admitted read before accepting a cursor motion', async t => {
    const { runtime, model, receipts } = await open(t, 3, 'abc');
    const waiting = await pressAll(runtime, model, keys);
    assert.deepEqual(waiting.editor.lines, ['abc']);
    assert.equal(waiting.editor.cursorCol, 1);
    const refused = await press(runtime, waiting, left);
    assert.equal(refused.editor.cursorCol, 1, 'navigation cannot move within the stale projection');
    const recovered = await press(runtime, refused, left);
    assert.deepEqual(recovered.editor.lines, [recoveredText]);
    assert.equal(recovered.editor.cursorCol, admittedCol);
    const moved = await press(runtime, recovered, left);
    assert.equal(moved.editor.cursorCol, admittedCol - 1);
    assert.deepEqual(receipts().map(entry => entry.kind), ['applied', 'refused', 'refused', 'refused']);
  });
}

for (const content of ['', 'abc']) {
  test('escape waits for the admitted insert at column zero in ' + JSON.stringify(content), async t => {
    const { runtime, model } = await open(t, 2, content);
    const waiting = await pressAll(runtime, model, ['i', 'X']);
    const recovered = await press(runtime, waiting, 'escape');
    assert.equal(recovered.editor.mode, waiting.editor.mode);
    assert.deepEqual(recovered.editor.lines, ['X' + content]);
    assert.equal(recovered.editor.cursorCol, 1);
    const normal = await press(runtime, recovered, 'escape');
    assert.equal(normal.editor.cursorCol, 0);
    const deleted = await press(runtime, normal, 'x');
    assert.deepEqual(deleted.editor.lines, [content]);
  });
}
