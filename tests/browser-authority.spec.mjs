import assert from 'node:assert/strict';
import { it } from 'node:test';
import { mountJimBrowser } from '../dist/web/mount-jim-browser.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';

it.skip('refuses a missing session before reading storage or touching the DOM', () => {
  const calls = [];
  const storage = { getItem(key) { calls.push(key); return null; } };
  const files = { '/a': { content: 'seed' } };
  assert.throws(() => mountJimBrowser({}, { files, storage }), /Echo session required/);
  assert.deepEqual(calls, []);
});

it.skip('refuses direct workspace composition without an Echo host', () => {
  const fsBundle = createWebFileSystem({});
  for (const echoAuthority of [undefined, null, {}, { host: {} }]) {
    assert.throws(() => createWebWorkspaceDependencies({
      fsBundle, initialColumns: 80, initialRows: 24, initialWorkingDirectory: '/', echoAuthority,
    }), /Echo session required/);
  }
});

it.skip('never consults a browser sidecar or installs a file mutation escape hatch', () => {
  const calls = [];
  const storage = {
    getItem(key) { calls.push(key); return 'sidecar'; },
    setItem(key) { calls.push(key); },
  };
  const files = createWebFileSystem({ '/a': { content: 'seed' } }, { storage });
  files.editorFile.saveEditorFile('/a', ['export']);
  assert.deepEqual(calls, []);
  assert.equal(files.setFile, undefined);
});
