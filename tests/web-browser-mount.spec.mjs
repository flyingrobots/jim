import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';
import { createWebEchoHost } from '../dist/adapters/web/web-echo-host.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import { WorkspaceMessageTypes } from '../dist/app/workspace/msg.js';
import { createJimBrowserRuntime } from '../dist/web/jim-browser-runtime.js';

const SCHEMA_PATH = '/workspace/schema.graphql';
const SCHEMA_TEXT = 'type User { id: ID! }';
const TICK_MESSAGE_TYPES = new Set([WorkspaceMessageTypes.TimeTick, WorkspaceMessageTypes.NotificationTick]);

function browserRuntime(initialFile) {
  const fsBundle = createWebFileSystem({ [SCHEMA_PATH]: { content: SCHEMA_TEXT } });
  const deps = createWebWorkspaceDependencies({
    fsBundle,
    initialColumns: 80,
    initialRows: 24,
    initialWorkingDirectory: '/workspace',
  });
  return createJimBrowserRuntime(deps, { fsBundle, initialFile });
}

// Runs a command list the way the browser driver does, feeding every message
// back through update until no command is left.
async function settle(runtime, [model, cmds]) {
  let current = model;
  let pending = [...cmds];
  const capabilities = { onPulse: () => ({ dispose() {} }), sleep: async () => {} };
  for (let budget = 0; pending.length > 0 && budget < 64; budget += 1) {
    const cmd = pending.shift();
    const dispatched = [];
    // Animation and clock commands may never resolve; give each a short window.
    const out = await Promise.race([
      Promise.resolve(cmd((msg) => dispatched.push(msg), capabilities)),
      new Promise((resolve) => setTimeout(() => resolve(undefined), 50)),
    ]);
    if (out && typeof out === 'object' && 'type' in out) dispatched.push(out);
    for (const msg of dispatched) {
      if (TICK_MESSAGE_TYPES.has(msg.type)) continue;
      const [next, nextCmds] = runtime.update(msg, current);
      current = next;
      pending.push(...nextCmds);
    }
  }
  return current;
}

describe('browser mount: initial file (#490, #504)', () => {
  it('opens a valid initialFile in the editor on startup', async () => {
    const runtime = browserRuntime(SCHEMA_PATH);
    const model = await settle(runtime, runtime.init());
    assert.equal(model.editor?.path, SCHEMA_PATH);
    assert.equal(model.editor?.lines.join('\n'), SCHEMA_TEXT);
    assert.equal(model.startupFileModalOpen, false);
  });

  it('keeps the default startup view when initialFile is omitted', async () => {
    const runtime = browserRuntime(undefined);
    const [model] = runtime.init();
    assert.equal(model.editor, undefined);
    assert.equal(model.textAuthority?.kind, 'none');
  });

  it('keeps the default startup view when initialFile names no file', async () => {
    const runtime = browserRuntime('/workspace/missing.graphql');
    const [model] = runtime.init();
    assert.equal(model.editor, undefined);
    assert.equal(model.textAuthority?.kind, 'none');
  });
});

describe('browser Echo host: reopen (#505)', () => {
  const basis = { kind: 'file', sha256: 'aa', byteLength: 12 };

  async function openAndEdit(host) {
    const opened = await host.openBuffer({
      bufferKey: SCHEMA_PATH,
      initialText: 'type User {}',
      projectionPath: SCHEMA_PATH,
      hostBasis: basis,
    });
    const edited = await host.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 5, endByte: 9, insertText: 'Post' });
    return { opened, edited };
  }

  it('keeps the edited text, head and version when the same import is reopened', async () => {
    const host = createWebEchoHost();
    const { opened, edited } = await openAndEdit(host);
    const reopened = await host.openBuffer({
      bufferKey: SCHEMA_PATH,
      initialText: 'type User {}',
      projectionPath: SCHEMA_PATH,
      hostBasis: basis,
    });
    assert.equal(reopened.kind, 'opened');
    assert.equal(reopened.bufferId, opened.bufferId);
    assert.equal(reopened.headId, edited.headId);
    assert.equal(reopened.bufferVersion, edited.bufferVersion);
    assert.deepEqual(reopened.importAnchor, opened.importAnchor);
    const observed = await host.observeWindow({
      bufferId: reopened.bufferId,
      basisHeadId: reopened.headId,
      startByte: 0,
      endByte: 12,
      maxBytes: 64,
    });
    assert.equal(observed.text, 'type Post {}');
  });

  it('refuses to reuse an edited buffer whose file changed, and keeps it', async () => {
    const host = createWebEchoHost();
    const { edited } = await openAndEdit(host);
    const refused = await host.openBuffer({
      bufferKey: SCHEMA_PATH,
      initialText: 'type Other {}',
      projectionPath: SCHEMA_PATH,
      hostBasis: { kind: 'file', sha256: 'bb', byteLength: 13 },
    });
    assert.equal(refused.kind, 'obstructed');
    assert.equal(refused.code, 'file-and-buffer-changed-since-import');
    const observed = await host.observeWindow({
      bufferId: edited.bufferId,
      basisHeadId: edited.headId,
      startByte: 0,
      endByte: 12,
      maxBytes: 64,
    });
    assert.equal(observed.text, 'type Post {}');
  });

  it('refuses a reopen from another projection path', async () => {
    const host = createWebEchoHost();
    await host.openBuffer({ bufferKey: SCHEMA_PATH, initialText: 'a', projectionPath: SCHEMA_PATH, hostBasis: basis });
    const refused = await host.openBuffer({
      bufferKey: SCHEMA_PATH,
      initialText: 'a',
      projectionPath: '/workspace/other.graphql',
      hostBasis: basis,
    });
    assert.equal(refused.kind, 'obstructed');
    assert.equal(refused.code, 'invalid-request');
  });

  it('refuses to reuse an unedited buffer whose file changed', async () => {
    const host = createWebEchoHost();
    await host.openBuffer({ bufferKey: SCHEMA_PATH, initialText: 'a', projectionPath: SCHEMA_PATH, hostBasis: basis });
    const refused = await host.openBuffer({
      bufferKey: SCHEMA_PATH,
      initialText: 'b',
      projectionPath: SCHEMA_PATH,
      hostBasis: { kind: 'missing' },
    });
    assert.equal(refused.kind, 'obstructed');
    assert.equal(refused.code, 'file-changed-since-import');
  });
});

describe('browser storage: unreadable persisted storage (#524)', () => {
  const seed = { [SCHEMA_PATH]: { content: SCHEMA_TEXT } };

  it('falls back to seed content when a storage read throws', () => {
    const writes = new Map();
    const storage = {
      getItem() {
        throw new Error('SecurityError: storage is disabled');
      },
      setItem: (k, v) => writes.set(k, v),
    };
    const fs = createWebFileSystem(seed, { storage });
    assert.equal(fs.getFile(SCHEMA_PATH)?.content, SCHEMA_TEXT);
    fs.editorFile.saveEditorFile(SCHEMA_PATH, ['type Post {}']);
    assert.equal(fs.getFile(SCHEMA_PATH)?.content, 'type Post {}');
  });

  it('still admits persisted content when storage works', () => {
    const store = new Map([[`jim.web.${SCHEMA_PATH}`, 'type Saved {}']]);
    const storage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
    const fs = createWebFileSystem(seed, { storage });
    assert.equal(fs.getFile(SCHEMA_PATH)?.content, 'type Saved {}');
    fs.editorFile.saveEditorFile(SCHEMA_PATH, ['type Next {}']);
    assert.equal(store.get(`jim.web.${SCHEMA_PATH}`), 'type Next {}');
  });
});
