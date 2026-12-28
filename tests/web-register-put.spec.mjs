import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { setImmediate } from 'node:timers/promises';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createEchoWasmHost } from '../dist/adapters/web/echo-wasm-host.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { installFakeDom } from './support/web-dom.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function mount(t, { content = 'type Query {}', readOnly = false, refuse = false } = {}) {
  let handle;
  t.after(() => handle?.stop());
  for (const key of ['window', 'document', 'ResizeObserver']) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else Reflect.deleteProperty(globalThis, key);
    });
  }
  const rows = new Map();
  const dom = installFakeDom((text, x, y) => {
    if (!rows.has(y)) rows.set(y, new Map());
    rows.get(y).set(x, text);
  });
  const proposals = [];
  const edits = [];
  const api = {
    ...echo,
    edit_propose(handle, basis, start, end, insert) {
      proposals.push({ start, end, insert });
      if (refuse) throw new Error('put refused');
      return echo.edit_propose(handle, basis, start, end, insert);
    },
  };
  const authority = withEchoReceiptLog(createEchoWasmHost(api, (_, text) => edits.push(text)));
  const initialFile = '/workspace/schema.graphql';
  handle = mountJimBrowser(dom.container, {
    files: { [initialFile]: { content, readOnly } }, initialFile, echoAuthority: authority,
  });
  await setImmediate();
  function screen() {
    rows.clear();
    handle.paint();
    return [...rows.values()].map(row => [...row].sort(([a], [b]) => a - b).map(([, v]) => v).join('')).join('\n');
  }
  async function press(keys) {
    for (const key of keys) dom.send('keydown', { key, shiftKey: key === 'P' });
    await setImmediate();
  }
  const setReadOnly = readOnly => handle.refreshFile(initialFile, content, { readOnly });
  return { press, proposals, edits, screen, setReadOnly, receipts: () => authority.receiptLog.entries().map(e => e.kind) };
}

it('keeps yy local and admits one linewise put through Echo', async t => {
  const { press, proposals, edits, screen, receipts } = await mount(t);
  assert.equal(screen().match(/typeQuery\{\}/g)?.length, 1);
  await press('yy');
  assert.deepEqual(proposals, []);
  assert.deepEqual(receipts(), []);
  await press('p');
  assert.deepEqual(edits, ['type Query {}\ntype Query {}']);
  assert.deepEqual(receipts(), ['applied']);
  assert.equal(screen().match(/typeQuery\{\}/g)?.length, 2);
});

it('inserts the yanked character after its original byte range even in repeated text', async t => {
  const { press, proposals, edits, receipts, screen } = await mount(t, { content: 'éégo' });
  await press('ylp');
  assert.deepEqual(proposals, [{ start: 2, end: 2, insert: 'é' }]);
  assert.deepEqual(edits, ['ééégo']);
  assert.deepEqual(receipts(), ['applied']);
  assert.match(screen(), /ééégo/);
});

it('retains the displayed reading on a refused put', async t => {
  const { press, edits, receipts, screen } = await mount(t, { refuse: true });
  await press('yyp');
  assert.deepEqual(receipts(), ['refused']);
  assert.deepEqual(edits, []);
  assert.equal(screen().match(/typeQuery\{\}/g)?.length, 1);
});

it('blocks put before admission on a read-only buffer', async t => {
  const { press, edits, proposals, receipts } = await mount(t, { readOnly: true });
  await press('yyp');
  assert.deepEqual(proposals, []);
  assert.deepEqual(receipts(), []);
  assert.deepEqual(edits, []);
});

it('places a linewise P at the start of the selected row', async t => {
  const { press, proposals, edits } = await mount(t, { content: 'a\nβ\nc' });
  await press('jyyP');
  assert.deepEqual(proposals, [{ start: 2, end: 2, insert: 'β\n' }]);
  assert.deepEqual(edits, ['a\nβ\nβ\nc']);
});

it('puts a character after the entire UTF-8 scalar under the cursor', async t => {
  const { press, proposals, edits } = await mount(t, { content: 'a😀z' });
  await press('yllp');
  assert.deepEqual(proposals, [{ start: 5, end: 5, insert: 'a' }]);
  assert.deepEqual(edits, ['a😀az']);
});

it('yanks a complete astral character and puts it before the cursor', async t => {
  const { press, proposals, edits } = await mount(t, { content: '😀z' });
  await press('ylP');
  assert.deepEqual(proposals, [{ start: 0, end: 0, insert: '😀' }]);
  assert.deepEqual(edits, ['😀😀z']);
});

it('keeps the register across a permission change and only puts when writable', async t => {
  const { press, proposals, edits, setReadOnly } = await mount(t);
  await press('yy');
  assert.equal(await setReadOnly(true), 'applied');
  await press('p');
  assert.deepEqual(proposals, []);
  assert.deepEqual(edits, []);
  assert.equal(await setReadOnly(false), 'applied');
  await press('p');
  assert.deepEqual(edits, ['type Query {}\ntype Query {}']);
});
