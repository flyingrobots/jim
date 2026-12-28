import { setImmediate as turn } from 'node:timers/promises';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { createWebEchoHost } from './support/web-echo-host.ts';

const path = '/workspace/schema.graphql';
const schema = 'type Query { id: ID! }';

function installDom(cleanup) {
  const input = Object.assign(new EventTarget(), { style: {}, focus() {}, remove() {} });
  const context = {
    setTransform() {}, fillRect() {}, fillText() {},
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
  };
  const canvas = Object.assign(new EventTarget(), { style: {}, getContext: () => context });
  const globals = {
    window: { devicePixelRatio: 1, requestAnimationFrame: () => 1, cancelAnimationFrame() {}, setTimeout },
    document: { createElement: (name) => name === 'textarea' ? input : canvas },
    ResizeObserver: class { observe() {} disconnect() {} },
  };
  for (const [name, value] of Object.entries(globals)) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    cleanup.push(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
    globalThis[name] = value;
  }
  const container = {
    clientWidth: 840, clientHeight: 340,
    replaceChildren(child) { child.parentElement = this; },
    appendChild(child) { child.parentElement = this; },
  };
  const key = (key, ctrlKey = false) => input.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey }));
  return { container, key };
}

async function open(t, { host = createWebEchoHost(), readOnly = false, callback, content = schema } = {}) {
  const cleanup = [];
  const { container, key } = installDom(cleanup);
  const changes = [];
  const saves = [];
  const echoAuthority = withEchoReceiptLog(host);
  const handle = mountJimBrowser(container, {
    files: { [path]: { content, readOnly } },
    initialFile: path,
    echoAuthority,
    onChange(file, text) { changes.push([file, text]); callback?.(); },
    onSave(file, text) { saves.push([file, text]); },
  });
  t.after(() => { handle.stop(); cleanup.forEach(restore => restore()); });
  await turn();
  assert.deepEqual(changes, [], 'opening the host file is silent');
  return { handle, changes, saves, key, receiptLog: echoAuthority.receiptLog };
}

function holdEdit() {
  const host = createWebEchoHost();
  const gate = Promise.withResolvers();
  const requests = [];
  return {
    requests,
    release: gate.resolve,
    host: {
      ...host,
      async replaceRange(request) {
        requests.push(request);
        await gate.promise;
        return host.replaceRange(request);
      },
    },
  };
}

test('an admitted schema change reaches the host before save and repaint stays silent', async (t) => {
  const { changes, saves, key, handle } = await open(t);
  key('i');
  key('é');
  await turn();
  handle.paint();
  assert.deepEqual(changes, [[path, 'é' + schema]]);
  assert.deepEqual(saves, []);
});

test('rapid typing waits for admission and delivers each complete text in order', async (t) => {
  const edit = holdEdit();
  const { changes, key } = await open(t, edit);
  key('i');
  key('a');
  key('b');
  key('c');
  await turn();
  assert.equal(edit.requests.length, 1);
  assert.deepEqual(changes, []);
  edit.release();
  await turn();
  assert.deepEqual(changes, ['a', 'ab', 'abc'].map(prefix => [path, prefix + schema]));
});

test('typing past the 1 MiB aperture delivers the whole admitted file before draining queued keys', async (t) => {
  const kibibyte = 1024;
  const row = '#'.repeat(kibibyte - 1) + '\n';
  const content = schema + '\n' + row.repeat(kibibyte) + '# fin é';
  const edit = holdEdit();
  const { changes, key } = await open(t, { ...edit, content });
  key('i');
  key('a');
  key('b');
  await turn();
  assert.equal(edit.requests.length, 1);
  assert.equal(changes.length, 0);
  edit.release();
  await turn();
  assert.equal(changes.length, 2, 'both admitted edits must reach the host');
  assert.deepEqual(changes, [[path, 'a' + content], [path, 'ab' + content]]);
});

test('a refusal never reports optimistic text', async (t) => {
  let calls = 0;
  const inner = createWebEchoHost();
  const host = {
    ...inner,
    replaceRange(request) { calls++; return inner.replaceRange({ ...request, basisHeadId: 'stale' }); },
  };
  const { key, changes, receiptLog } = await open(t, { host });
  key('i');
  key('x');
  key('y');
  await turn();
  assert.equal(calls, 1);
  assert.equal(receiptLog.entries().at(-1).code, 'stale-basis');
  assert.deepEqual(changes, []);
});

test('a read-only host file never produces an edit notification', async (t) => {
  const { key, changes } = await open(t, { readOnly: true });
  key('i');
  key('x');
  await turn();
  assert.deepEqual(changes, []);
});

test('stopping drops any outstanding admission and queued typing', async (t) => {
  const edit = holdEdit();
  const { key, handle, changes } = await open(t, edit);
  key('i');
  key('x');
  key('y');
  await turn();
  assert.equal(edit.requests.length, 1);
  handle.stop();
  edit.release();
  await turn();
  assert.equal(edit.requests.length, 1);
  assert.deepEqual(changes, []);
});

test('an externally admitted change and a browser repaint never feed text back to the host', async (t) => {
  const inner = createWebEchoHost();
  let buffer;
  const host = {
    ...inner,
    async openBuffer(request) {
      buffer = await inner.openBuffer(request);
      return buffer;
    },
  };
  const { changes, handle } = await open(t, { host });
  const result = await host.replaceRange({
    bufferId: buffer.bufferId, basisHeadId: buffer.headId, startByte: 0, endByte: 0, insertText: '# host\n',
  });
  assert.equal(result.kind, 'applied');
  handle.paint();
  await turn();
  assert.deepEqual(changes, []);
});

test('a failed read-back waits for Echo to reobserve the admitted head', async (t) => {
  const inner = createWebEchoHost();
  let fail = false;
  let retries = 0;
  const host = {
    ...inner,
    observeWindow(request) {
      if (!fail) return inner.observeWindow(request);
      fail = false;
      retries++;
      return inner.observeWindow({ ...request, basisHeadId: 'stale' });
    },
  };
  const { key, changes } = await open(t, { host });
  fail = true;
  key('i');
  key('x');
  await turn();
  assert.equal(retries, 1);
  assert.deepEqual(changes, [[path, 'x' + schema]]);
});

test('a failed callback cannot release queued typing', async (t) => {
  const edit = holdEdit();
  const { key, changes } = await open(t, { ...edit, callback() { throw new Error('compile failed'); } });
  key('i');
  key('x');
  key('y');
  edit.release();
  await turn();
  assert.deepEqual(changes, [[path, 'x' + schema]]);
  assert.equal(edit.requests.length, 1);
});

test('a recovery read notifies only the confirmed edit and discards queued input', async (t) => {
  const inner = createWebEchoHost();
  const gate = Promise.withResolvers();
  let reads = 0;
  let editing = false;
  const host = {
    ...inner,
    async observeWindow(request) {
      if (!editing) return inner.observeWindow(request);
      reads++;
      if (reads === 1) return inner.observeWindow({ ...request, basisHeadId: 'stale' });
      if (reads === 2) await gate.promise;
      return inner.observeWindow(request);
    },
  };
  const { key, changes } = await open(t, { host });
  editing = true;
  key('i');
  key('x');
  key('z');
  await turn();
  key('y');
  await turn();
  assert.equal(reads, 3);
  assert.deepEqual(changes, [[path, 'x' + schema]]);
  gate.resolve();
  await turn();
  assert.deepEqual(changes, [[path, 'x' + schema]]);
});

test('an overflowing input backlog reports the failure and discards the batch', async (t) => {
  const edit = holdEdit();
  const errors = [];
  const previous = globalThis.reportError;
  globalThis.reportError = error => errors.push(error);
  t.after(() => {
    if (previous) globalThis.reportError = previous;
    else Reflect.deleteProperty(globalThis, 'reportError');
  });
  const { key, changes } = await open(t, edit);
  key('i');
  key('x');
  for (let i = 0; i < 260; i++) key('y');
  assert.equal(errors.length, 1);
  edit.release();
  await turn();
  assert.equal(edit.requests.length, 1);
  assert.deepEqual(changes, [[path, 'x' + schema]]);
});

for (const backlog of [1, 257]) {
  test(`Ctrl-C stops the mount with ${backlog} buffered inputs before the host replies`, async t => {
    const edit = holdEdit();
    const { key, handle, changes } = await open(t, edit);
    t.after(edit.release);
    key('i');
    key('x');
    await turn();
    assert.equal(edit.requests.length, 1);
    for (let i = 0; i < backlog; i++) key('y');
    key('c', true);
    assert.equal(await handle.refreshFile(path, 'ignored'), 'stopped');
    edit.release();
    await turn();
    assert.deepEqual(changes, []);
    assert.equal(edit.requests.length, 1);
  });
}

test('Ctrl-C bypasses refresh deferral', async t => {
  const { key, handle } = await open(t);
  const refresh = handle.refreshFile(path, 'changed');
  key('c', true);
  assert.equal(await refresh, 'stopped');
});
