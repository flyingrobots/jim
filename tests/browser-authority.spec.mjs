import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';

it('refuses a missing session before reading storage or touching the DOM', () => {
  const calls = [];
  const storage = { getItem(key) { calls.push(key); return null; } };
  const files = { '/a': { content: 'seed' } };
  assert.throws(() => mountJimBrowser({}, { files, storage }), /Echo session required/);
  assert.deepEqual(calls, []);
});

it('refuses direct workspace composition without an Echo host', () => {
  const fsBundle = createWebFileSystem({});
  for (const echoAuthority of [undefined, null, {}, { host: {} }]) {
    assert.throws(() => createWebWorkspaceDependencies({
      fsBundle, initialColumns: 80, initialRows: 24, initialWorkingDirectory: '/', echoAuthority,
    }), /Echo session required/);
  }
});

it('never consults a browser sidecar or installs a file mutation escape hatch', () => {
  const calls = [];
  const storage = {
    getItem(key) { calls.push(key); return 'sidecar'; },
    setItem(key) { calls.push(key); },
  };
  const files = createWebFileSystem({ '/a': { content: 'seed' } }, { storage });
  assert.throws(() => files.editorFile.saveEditorFile('/a', ['export']), /export sink/);
  assert.deepEqual(calls, []);
  assert.equal(files.setFile, undefined);
});

it('reports unavailable WASM without mounting the demo', async (t) => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'document');
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'document', previous);
    else delete globalThis.document;
  });
  const { promise, resolve } = Promise.withResolvers();
  const editor = { set textContent(text) { resolve(text); } };
  globalThis.document = { getElementById: () => editor };
  t.mock.method(globalThis, 'fetch', async () => new Response('external seed'));
  await import('../dist/web/demo.js');
  assert.match(await promise, /Echo could not start.*unavailable/);
});

it('refuses asynchronous export without marking the new bytes saved', () => {
  for (const onSave of [async () => { throw new Error('disk full'); }, () => ({ then(resolve) { resolve(); } })]) {
    const { editorFile } = createWebFileSystem({ '/a': { content: 'seed' } }, { onSave });
    const before = editorFile.loadEditorFile('/a');
    assert.throws(() => editorFile.saveEditorFile('/a', ['changed']), /synchronous/);
    assert.deepEqual(editorFile.loadEditorFile('/a'), before);
  }
});
