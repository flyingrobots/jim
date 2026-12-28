import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { it } from 'node:test';
import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createEchoWasmHost } from '../dist/adapters/web/echo-wasm-host.js';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';
import { openWorkspaceFileEntry } from '../dist/app/workspace/file-tree.js';
import { createBrowserRefresh } from '../dist/web/browser-refresh.js';
import { createJimBrowserRuntime } from '../dist/web/jim-browser-runtime.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { press, runCommand, settle, startedModel } from './support/jim-runtime-driver.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function openTwoFiles(pauseAt) {
  const first = '/workspace/a.txt';
  const second = '/workspace/b.txt';
  const saved = [];
  const echoAuthority = withEchoReceiptLog(createEchoWasmHost(echo));
  const fsBundle = createWebFileSystem({ [first]: { content: 'original' }, [second]: { content: 'other' } }, {
    echoHost: echoAuthority.host,
    onSave(path, content) { saved.push([path, content]); },
  });
  const base = createWebWorkspaceDependencies({
    fsBundle, echoAuthority, initialColumns: 120, initialRows: 30, initialWorkingDirectory: '/workspace',
  });
  // Supply the optional save capability from the test host's actual current reading.
  const exportSnapshot = async ({ bufferId, basisHeadId, byteRange }) => {
    const endByte = byteRange.endByte.value;
    const reading = await echoAuthority.host.observeWindow({ bufferId, basisHeadId, startByte: 0, endByte, maxBytes: endByte });
    assert.equal(reading.kind, 'observed');
    assert.equal(reading.byteLength, endByte);
    return { kind: 'exported', bufferId, basisHeadId, byteRange, readingId: reading.readingId, text: reading.text };
  };
  const deps = { ...base, productionTextSession: { ...base.productionTextSession, exportSnapshot } };
  const runtime = createJimBrowserRuntime(deps, { fsBundle, initialFile: first });
  let model = await startedModel(runtime);
  const open = path => settle(runtime, openWorkspaceFileEntry(model, model.entries.find(entry => entry.path === path), deps.nowMs, deps));
  model = await open(second);

  let next;
  const paused = Promise.withResolvers();
  const resume = Promise.withResolvers();
  const pause = operation => async request => {
    paused.resolve();
    await resume.promise;
    return operation(request);
  };
  const sources = { fsBundle, deps };
  if (pauseAt === 'import') sources.fsBundle = { ...fsBundle, importFile: pause(fsBundle.importFile) };
  if (pauseAt === 'read') {
    const session = deps.productionTextSession;
    sources.deps = { ...deps, productionTextSession: { ...session, observeWindow: pause(session.observeWindow) } };
  }
  const refresh = createBrowserRefresh(sources, {
    current: () => model, stopped: () => false, apply(result) { next = result; },
  });
  const updateFirst = async (current, target = first) => {
    model = current;
    assert.equal(await refresh.refreshFile(target, 'updated'), 'applied');
    model = await settle(runtime, next);
    return model;
  };
  const settleWhilePaused = async commands => {
    await paused.promise;
    model = await settle(runtime, [model, commands]);
    resume.resolve();
    return model;
  };
  return { first, second, runtime, model, saved, updateFirst, activateFirst: () => open(first), settleWhilePaused };
}

it('settles :wq after activating a buffer refreshed while inactive', async () => {
  const { first, second, runtime, model: opened, saved, updateFirst, activateFirst } = await openTwoFiles();
  const before = opened.textRequestId;
  let model = await updateFirst(opened);
  assert.equal(model.editor.path, second);
  assert.deepEqual(model.editor.lines, ['other']);
  model = await activateFirst();
  assert.deepEqual(model.editor.lines, ['updated']);
  const refreshed = model.textAuthority.lastHostRequestId;
  assert.equal(refreshed, before + 1);
  assert.equal(model.textRequestId, refreshed);
  const savedModel = await runCommand(runtime, model, 'wq');
  assert.deepEqual(saved, [[first, 'updated']]);
  assert.equal(savedModel.quitAfterSaveRequestId, undefined);
  assert.equal(savedModel.quitConfirmOpen, true);
  assert.equal(savedModel.textAuthority.lastHostRequestId, refreshed + 1);
});

it('keeps a pending active edit eligible to settle during an inactive refresh', async () => {
  const { runtime, model, updateFirst } = await openTwoFiles();
  const [editing, commands] = runtime.update({ type: 'key', key: 'x', ctrl: false, shift: false, alt: false }, model);
  assert.ok(commands.length);
  const refreshed = await updateFirst(editing);
  const settled = await settle(runtime, [refreshed, commands]);
  assert.deepEqual(settled.editor.lines, ['ther']);
  assert.equal(settled.textAuthority.pendingIntentStatus, 'admitted');
});

for (const [pauseAt, target] of [['import', '/workspace/new.txt'], ['import', '/workspace/a.txt'], ['read', '/workspace/a.txt']]) {
  it('preserves an active edit settled during ' + pauseAt + ' of ' + target, async () => {
    const app = await openTwoFiles(pauseAt);
    const [editing, commands] = app.runtime.update({ type: 'key', key: 'x', ctrl: false, shift: false, alt: false }, app.model);
    const pending = app.updateFirst(editing, target);
    const edited = await app.settleWhilePaused(commands);
    assert.deepEqual(edited.editor.lines, ['ther']);
    const refreshed = await pending;
    assert.equal(refreshed.editor.path, app.second);
    assert.deepEqual(refreshed.editor.lines, ['ther']);
    assert.equal(refreshed.textAuthority.dirty, true);
    assert.equal(refreshed.textAuthority.pendingIntentStatus, 'admitted');
    assert.deepEqual(refreshed.buffers[refreshed.activeBufferId].editorProjection.lines, ['ther']);
    assert.deepEqual((await press(app.runtime, refreshed, 'x')).editor.lines, ['her']);
    if (target === app.first) assert.deepEqual((await app.activateFirst()).editor.lines, ['updated']);
    else assert.ok(refreshed.entries.some(entry => entry.path === target));
  });
}
