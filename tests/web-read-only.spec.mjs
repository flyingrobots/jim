import { it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createEchoWasmHost } from '../dist/adapters/web/echo-wasm-host.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { installFakeDom } from './support/web-dom.mjs';
import { jimRuntime, pressAll, settle } from './support/jim-runtime-driver.mjs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function editMountedFile(readOnly, keys) {
  const file = '/workspace/report.txt';
  const changes = [];
  const host = createEchoWasmHost(echo, (_path, text) => changes.push(text));
  const attempts = [];
  const observed = [];
  const echoAuthority = withEchoReceiptLog({
    ...host,
    async observeWindow(request) {
      const result = await host.observeWindow(request);
      observed.push(result.text);
      return result;
    },
    replaceRange(request) {
      attempts.push(request);
      return host.replaceRange(request);
    },
  });
  const dom = installFakeDom();
  const handle = mountJimBrowser(dom.container, {
    echoAuthority,
    initialFile: file,
    files: { [file]: { content: 'original', readOnly } },
  });
  try {
    await setImmediate();
    assert.equal(observed.at(-1), 'original');
    for (const key of keys) {
      dom.send('keydown', { key });
      await setImmediate();
    }
    return { writes: attempts.length, changes, text: observed.at(-1) };
  } finally {
    handle.stop();
  }
}

it('refuses read-only mutations before Echo admission while writable x still commits', async (t) => {
  for (const key of ['window', 'document', 'ResizeObserver']) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  assert.deepEqual(await editMountedFile(false, ['x']), { writes: 1, changes: ['riginal'], text: 'riginal' });
  const keys = ['i', 'x', 'Escape', 'o', 'Escape', 'd', 'd', 'c', 'c', 'Escape', 'p'];
  assert.deepEqual(await editMountedFile(true, keys), { writes: 0, changes: [], text: 'original' });
});

it('keeps cursor motion available on read-only text', async () => {
  const { runtime } = jimRuntime({ readOnly: true, text: 'original' });
  const opened = await settle(runtime, runtime.init());
  assert.equal(opened.editor.readOnly, true);
  const moved = await pressAll(runtime, opened, ['l', 'right']);
  assert.equal(moved.editor.cursorCol, 2);
  assert.deepEqual(moved.editor.lines, ['original']);
});

it('rejects insert-mode proposals if either the editor or the opened authority is read-only', async () => {
  const { runtime } = jimRuntime({ text: 'original' });
  const opened = await settle(runtime, runtime.init());
  const inserting = await pressAll(runtime, opened, ['i']);
  for (const source of ['textAuthority', 'editor']) {
    const locked = { ...inserting, [source]: { ...inserting[source], readOnly: true } };
    const result = await pressAll(runtime, locked, ['a', 'delete', 'enter']);
    assert.equal(result.textRequestId, locked.textRequestId, source);
    assert.deepEqual(result.editor.lines, ['original']);
  }
});
