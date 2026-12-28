import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function pendingInsert() {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const app = await openedHarness({
    hostLines: [''], productionTextSession: createWorkspaceProductionTextSession(createEchoWasmHost(echo)),
  });
  await app.key('i');
  const [first] = await app.key('a');
  return { app, first };
}

test('new keys during replay share the remaining prefix and drain in FIFO order', async () => {
  const { app, first } = await pendingInsert();
  await app.key('b');
  await app.key('c');
  const earlier = app.model.queuedInput;
  await app.key('d');
  assert.ok(earlier.back);
  assert.equal(app.model.queuedInput.back.next, earlier.back);
  const [reading, commands] = app.runtime.update(await first(), app.model);
  app.setModel(reading);
  const remaining = reading.queuedInput.front;
  await app.key('🙂');
  assert.equal(app.model.queuedInput.front, remaining);
  for (const command of commands) {
    const message = await command();
    if (message) await applyWorkspaceMessage(app, message);
  }
  assert.deepEqual(app.model.editor.lines, ['abcd🙂']);
  assert.equal(earlier.back.key.key, 'c');
  assert.equal(earlier.back.next, undefined);
  assert.equal(app.model.queuedInput, undefined);
});

test('a 40k burst appends and drains with shared tails and no recursive traversal', async () => {
  const { app, first } = await pendingInsert();
  const { updateWithQueuedInput } = await importDist('app', 'workspace', 'workspace-input-queue.js');
  const edit = await first();
  let model = app.model;
  const keys = Array.from({ length: 40000 }, (_, index) => ({
    type: 'key', key: String(index % 10), ctrl: false, alt: false, shift: false,
  }));
  for (const key of keys) {
    const previous = model.queuedInput?.back;
    [model] = app.runtime.update(key, model);
    if (key === keys[0]) assert.equal(model.queuedInput.front.key, key);
    else assert.equal(model.queuedInput.back.next, previous);
  }
  // Model one host acknowledgement per key without measuring document materialization.
  const dispatched = [];
  function dispatch(message, state) {
    const accepted = message.type === edit.type;
    if (!accepted) dispatched.push(message);
    const pendingIntentStatus = accepted ? 'admitted' : 'predicted';
    const textRequestId = state.textRequestId + (accepted ? 0 : 1);
    return [{ ...state, textRequestId, textAuthority: { ...state.textAuthority, pendingIntentStatus } }, []];
  }
  for (const key of keys) {
    const previous = model.queuedInput.front;
    [model] = updateWithQueuedInput({ ...edit, requestId: model.textRequestId }, model, dispatch);
    if (previous.next) assert.equal(model.queuedInput.front, previous.next);
    assert.equal(dispatched.at(-1), key);
  }
  assert.equal(dispatched.length, keys.length);
  assert.equal(model.queuedInput, undefined);
});
