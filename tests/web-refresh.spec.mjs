import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { it } from 'node:test';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { editorFileFingerprintFromText } from '../dist/ports/editor-file-fingerprint.js';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createEchoWasmHost } from '../dist/adapters/web/echo-wasm-host.js';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

const path = '/workspace/report.txt';

async function embed(t, { readOnly = false, directory = false, api = echo, allowImports = true, onChange, extraFiles } = {}) {
  const input = Object.assign(new EventTarget(), { style: {}, focus() {}, remove() {} });
  const rows = new Map();
  const ctx = {
    setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {},
    fillText(text, x, y) {
      if (!rows.has(y)) rows.set(y, new Map());
      rows.get(y).set(x, text);
    },
  };
  const canvas = Object.assign(new EventTarget(), { style: {}, getContext: () => ctx });
  let frame;
  globalThis.window = { devicePixelRatio: 1, requestAnimationFrame: cb => { frame = cb; return 1; }, cancelAnimationFrame() {}, setTimeout };
  globalThis.document = { createElement: tag => tag === 'textarea' ? input : canvas };
  const container = {
    clientWidth: 1050, clientHeight: 510,
    replaceChildren(el) { el.parentElement = this; }, appendChild() {},
  };
  const edits = [];
  const port = createEchoWasmHost(api, (_, text) => edits.push(text));
  if (!allowImports) delete port.refreshBuffer;
  const authority = withEchoReceiptLog(port);
  const handle = mountJimBrowser(container, {
    files: { ...extraFiles, [path]: { content: 'original', readOnly } },
    initialFile: directory ? undefined : path,
    echoAuthority: authority,
    onChange,
  });
  t.after(() => { handle.stop(); delete globalThis.window; delete globalThis.document; });
  await setImmediate();
  function screen() {
    rows.clear();
    handle.paint();
    return [...rows.values()].map(row => [...row].sort(([a], [b]) => a - b).map(([, v]) => v).join('')).join('\n');
  }
  const key = (key, ctrlKey = false) => input.dispatchEvent(Object.assign(new Event('keydown', { cancelable: true }), { key, ctrlKey }));
  if (directory) {
    key('b', true);
    const start = performance.now();
    for (let i = 1; i <= 4; i++) frame(start + i * 80);
  }
  return { handle, screen, key, edits, host: authority.host, entries: authority.receiptLog.entries };
}

it('imports a clean read-only artifact through Echo without echoing a local edit', async t => {
  const { handle, screen, entries, edits, key } = await embed(t, { readOnly: true });
  assert.match(screen(), /original/);
  assert.equal(await handle.refreshFile(path, 'updated', { readOnly: true }), 'applied');
  assert.match(screen(), /updated/);
  assert.doesNotMatch(screen(), /original/);
  assert.equal(await handle.refreshFile(path, 'newer'), 'applied');
  key('i');
  await setImmediate();
  assert.match(screen(), /NORMAL.*read-only/);
  assert.match(screen(), /newer/);
  assert.deepEqual(edits, []);
  assert.deepEqual(entries().map(e => e.kind), ['applied', 'applied']);
});

it('keeps pending and committed local edits when a host update conflicts', async t => {
  const { handle, screen, key, entries, edits } = await embed(t);
  key('i');
  key('x');
  assert.equal(await handle.refreshFile(path, 'overwrite'), 'conflict');
  await setImmediate();
  assert.deepEqual(edits, ['xoriginal']);
  assert.equal(await handle.refreshFile(path, 'overwrite'), 'conflict');
  assert.match(screen(), /xoriginal/);
  assert.equal(entries().length, 1);
});

it('shows a new admitted file in the active directory', async t => {
  const { handle, screen } = await embed(t, { directory: true });
  assert.match(screen(), /report\.txt/);
  assert.doesNotMatch(screen(), /added\.txt/);
  assert.equal(await handle.refreshFile('/workspace/added.txt', 'created'), 'applied');
  assert.match(screen(), /added\.txt/);
  assert.match(screen(), /report\.txt/);
});

it('keeps the visible file on Echo refusal and stops accepting host updates after teardown', async t => {
  const api = { ...echo, edit_propose() { throw new Error('refused by Echo'); } };
  const { handle, screen, entries } = await embed(t, { api });
  assert.equal(await handle.refreshFile(path, 'replacement'), 'refused');
  assert.match(screen(), /original/);
  assert.equal(entries()[0].kind, 'refused');
  handle.stop();
  assert.equal(await handle.refreshFile(path, 'replacement'), 'stopped');
  assert.equal(entries().length, 1);
});

it('orders artifact updates and replays local input against the admitted text', async t => {
  const { handle, key, edits, screen } = await embed(t);
  const first = handle.refreshFile(path, 'initial🦀');
  const second = handle.refreshFile('/workspace/build/generated.rs', 'pub fn main() {}', { readOnly: true });
  key('i');
  key('z');
  assert.deepEqual(await Promise.all([first, second]), ['applied', 'applied']);
  await setImmediate();
  assert.deepEqual(edits, ['zinitial🦀']);
  assert.match(screen(), /zinitial/);
});

it('distinguishes a failed read after admission from refusal and retries without a second edit', async t => {
  let fail = false;
  const api = { ...echo, edit_read(...args) {
    if (fail) throw new Error('no read');
    return echo.edit_read(...args);
  } };
  const { handle, entries, screen } = await embed(t, { api });
  fail = true;
  assert.equal(await handle.refreshFile(path, 'committed'), 'unobserved');
  assert.doesNotMatch(screen(), /original/);
  fail = false;
  assert.equal(await handle.refreshFile(path, 'committed'), 'applied');
  assert.match(screen(), /committed/);
  assert.equal(entries().filter(e => e.kind === 'applied').length, 1);
});

it('refuses conflicting and ambiguous file paths before proposing to Echo', async t => {
  const { handle, entries, screen } = await embed(t);
  for (const invalid of ['/', '/workspace', path + '/child', '/workspace/../workspace/report.txt', 'relative']) {
    assert.equal(await handle.refreshFile(invalid, 'override'), 'refused');
  }
  assert.match(screen(), /original/);
  assert.deepEqual(entries(), []);
});

it('refuses to replace a head advanced by another client of the same host', async t => {
  const { host, handle, entries } = await embed(t);
  const fingerprint = editorFileFingerprintFromText('original');
  const request = {
    bufferKey: path, initialText: 'original', projectionPath: path,
    hostBasis: { kind: 'file', sha256: fingerprint.digest, byteLength: fingerprint.byteLength },
  };
  const opened = await host.openBuffer(request);
  const edit = await host.replaceRange({
    bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 0, insertText: 'external',
  });
  assert.equal(edit.kind, 'applied');
  assert.equal(await handle.refreshFile(path, 'overwrite'), 'refused');
  assert.equal((await host.openBuffer(request)).headId, edit.headId);
  assert.deepEqual(entries().map(e => e.kind), ['applied', 'refused']);
});

it('rejects malformed imports from JavaScript before admitting bytes', async t => {
  const { handle, entries, screen } = await embed(t);
  assert.equal(await handle.refreshFile(path, null), 'refused');
  assert.equal(await handle.refreshFile(null, 'ignored'), 'refused');
  assert.equal(await handle.refreshFile(path, 'ignored', { readOnly: 'false' }), 'refused');
  assert.deepEqual(entries(), []);
  assert.match(screen(), /original/);
});

it('has no local fallback when the session lacks host import support', async t => {
  const { handle, screen, entries } = await embed(t, { allowImports: false, directory: true });
  assert.equal(await handle.refreshFile('/workspace/added.txt', 'ignored'), 'refused');
  assert.doesNotMatch(screen(), /added\.txt/);
  assert.deepEqual(entries(), []);
});

for (const [scenario, content, options] of [
  ['replacement', 'abc'],
  ['unchanged bytes', 'original'],
  ['read-only conversion', 'abc', { readOnly: true }],
]) {
  it(`keeps typed input in insert mode during a host refresh with ${scenario}`, async t => {
    const { handle, screen, key, edits, entries } = await embed(t);
    key('i');
    const pending = handle.refreshFile(path, content, options);
    key('x');
    const status = await pending;
    await setImmediate();
    assert.deepEqual(edits, ['xoriginal']);
    assert.equal(status, 'busy');
    assert.match(screen(), /xoriginal/);
    assert.deepEqual(entries().map(entry => entry.kind), ['applied']);
  });
}

it('keeps a pending normal-mode command bound to the original buffer', async t => {
  const { handle, key, edits } = await embed(t);
  key('d');
  const pending = handle.refreshFile(path, 'replacement');
  key('d');
  const status = await pending;
  await setImmediate();
  assert.equal(status, 'busy');
  assert.deepEqual(edits, ['']);
});

it('notifies only the local edit between an admitted and a conflicting refresh', async t => {
  const changes = [];
  const { handle, key, screen } = await embed(t, { onChange: (...args) => changes.push(args) });
  assert.equal(await handle.refreshFile(path, 'updated'), 'applied');
  assert.match(screen(), /updated/);
  assert.deepEqual(changes, []);
  key('i');
  key('x');
  await setImmediate();
  assert.deepEqual(changes, [[path, 'xupdated']]);
  assert.equal(await handle.refreshFile(path, 'replacement'), 'conflict');
  await setImmediate();
  assert.match(screen(), /xupdated/);
  assert.deepEqual(changes, [[path, 'xupdated']]);
});

it('serializes held typing through change notifications after refresh', async t => {
  const changes = [];
  const { handle, key, edits } = await embed(t, { onChange: (...args) => changes.push(args) });
  const pending = handle.refreshFile(path, 'abc');
  key('i');
  key('x');
  key('y');
  assert.equal(await pending, 'applied');
  await setImmediate();
  assert.deepEqual(changes, [[path, 'xabc'], [path, 'xyabc']]);
  assert.deepEqual(edits, ['xabc', 'xyabc']);
});

it('preserves a typing burst when each change refreshes a generated artifact', async t => {
  const changes = [];
  const imports = [];
  const { handle, key } = await embed(t, {
    onChange(_, text) {
      changes.push(text);
      imports.push(handle.refreshFile('/workspace/build/output.txt', text, { readOnly: true }));
    },
  });
  for (const char of 'iabc') key(char);
  await setImmediate();
  assert.deepEqual(changes, ['aoriginal', 'aboriginal', 'abcoriginal']);
  assert.deepEqual(await Promise.all(imports), ['applied', 'applied', 'applied']);
});

for (const toggle of [false, true]) {
  it(`keeps the cursor on a same-head refresh${toggle ? ' across permission changes' : ''}`, async t => {
    const changes = [];
    const { handle, key, screen, edits } = await embed(t, { onChange: (...args) => changes.push(args) });
    key('l');
    if (toggle) {
      assert.equal(await handle.refreshFile(path, 'original', { readOnly: true }), 'applied');
      assert.match(screen(), /read-only/);
      assert.deepEqual(changes, []);
    }
    const pending = handle.refreshFile(path, 'original', { readOnly: false });
    key('x');
    assert.equal(await pending, 'applied');
    await setImmediate();
    assert.deepEqual(edits, ['oiginal']);
    assert.deepEqual(changes, [[path, 'oiginal']]);
  });
}

const target = '/workspace/build/target.txt';

async function selectExpandedChild(t) {
  const changes = [];
  const browser = await embed(t, {
    directory: true,
    extraFiles: { [target]: { content: 'selected' } },
    onChange: (...args) => changes.push(args),
  });
  browser.key('j');
  browser.key('l');
  browser.key('l');
  await setImmediate();
  assert.match(browser.screen(), /target\.txt/);
  return { ...browser, changes };
}

for (const added of ['/elsewhere/new.txt', '/workspace/added.txt', '/workspace/build/added.txt']) {
  it(`keeps Enter on the selected child during import of ${added}`, async t => {
    const { handle, key, changes } = await selectExpandedChild(t);
    const pending = handle.refreshFile(added, 'generated');
    key('Enter');
    assert.equal(await pending, 'applied');
    await setImmediate();
    key('i');
    key('x');
    await setImmediate();
    assert.deepEqual(changes, [[target, 'xselected']]);
  });
}

it('shows newly imported siblings inside the expanded directory', async t => {
  const { handle, screen } = await selectExpandedChild(t);
  assert.equal(await handle.refreshFile('/workspace/build/added.txt', 'generated'), 'applied');
  assert.match(screen(), /added\.txt/);
  assert.match(screen(), /target\.txt/);
});

it('adds a new collapsed directory after its sibling and expands it on request', async t => {
  const { handle, screen, key, changes } = await selectExpandedChild(t);
  const artifact = '/workspace/build/zdir/artifact.txt';
  assert.equal(await handle.refreshFile(artifact, 'generated'), 'applied');
  assert.match(screen(), /zdir/);
  assert.doesNotMatch(screen(), /artifact\.txt/);
  key('j');
  key('l');
  assert.match(screen(), /artifact\.txt/);
  key('l');
  key('Enter');
  await setImmediate();
  key('i');
  key('x');
  await setImmediate();
  assert.deepEqual(changes, [[artifact, 'xgenerated']]);
});

for (const dirty of [false, true]) {
  it(`refresh after a refused edit respects the prior ${dirty ? 'dirty' : 'clean'} head`, async t => {
    let refuse = false;
    const api = { ...echo, edit_propose(...args) {
      if (refuse) throw new Error('edit refused');
      return echo.edit_propose(...args);
    } };
    const { handle, entries, key, screen } = await embed(t, { api });
    if (dirty) {
      key('x');
      await setImmediate();
    }
    refuse = true;
    key('x');
    await setImmediate();
    assert.equal(entries().at(-1).kind, 'refused');
    refuse = false;
    const result = await handle.refreshFile(path, 'updated');
    if (dirty) {
      assert.equal(result, 'conflict');
      assert.match(screen(), /\briginal\b/);
      assert.deepEqual(entries().map(entry => entry.kind), ['applied', 'refused']);
    } else {
      assert.equal(result, 'applied');
      assert.match(screen(), /updated/);
      assert.deepEqual(entries().map(entry => entry.kind), ['refused', 'applied']);
    }
  });
}

it('refresh cannot overwrite an admitted edit still awaiting read-back', async t => {
  let unavailable = false;
  const api = { ...echo, edit_read(...args) {
    if (unavailable) throw new Error('read unavailable');
    return echo.edit_read(...args);
  } };
  const { handle, entries, key } = await embed(t, { api });
  unavailable = true;
  key('x');
  await setImmediate();
  const before = entries().map(entry => entry.kind);
  assert.deepEqual(before, ['applied', 'refused', 'refused']);
  unavailable = false;
  assert.equal(await handle.refreshFile(path, 'overwrite'), 'conflict');
  assert.deepEqual(entries().map(entry => entry.kind), before);
});
