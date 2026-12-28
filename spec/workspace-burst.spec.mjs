import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function open(hostLines) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  return openedHarness({ hostLines, productionTextSession });
}

test('browser burst input settles once in order even when the first result is delivered twice', async () => {
  const app = await open(['']);
  await app.key('i');
  const [first] = await app.key('H');
  for (const key of 'ello Jim🙂') assert.deepEqual(await app.key(key), []);

  const result = await first();
  await applyWorkspaceMessage(app, result);
  assert.deepEqual(app.model.editor.lines, ['Hello Jim🙂']);
  await applyWorkspaceMessage(app, result);
  assert.deepEqual(app.model.editor.lines, ['Hello Jim🙂']);
  assert.equal(app.model.queuedInput, undefined);
});

test('refusing the first edit cancels its queued input and save', async () => {
  const app = await openedHarness({ readings: ['abc'], editObstruction: productionTextObstruction('refused') });
  await app.key('i');
  const [first] = await app.key('x');
  await app.key('y');
  await app.key('s', { ctrl: true });
  await applyWorkspaceMessage(app, await first());
  assert.equal(app.calls.insert.length, 1);
  assert.equal(app.model.queuedInput, undefined);
  assert.deepEqual(app.savedFiles, []);
});

test('switching buffer identity prevents queued input from following a late result', async () => {
  const app = await openedHarness({ readings: ['abc', 'xabc'] });
  await app.key('i');
  const [first] = await app.key('x');
  await app.key('y');
  assert.ok(app.model.queuedInput);
  app.setModel({ ...app.model, textAuthority: { ...app.model.textAuthority, bufferId: 'other' } });
  await applyWorkspaceMessage(app, await first());
  assert.equal(app.calls.insert.length, 1);
  assert.equal(app.model.queuedInput, undefined);
  assert.deepEqual(app.model.editor.lines, ['abc']);
});

test('a missed read waits for its admitted head before replaying queued input', async () => {
  const app = await open(['']);
  const session = app.productionTextSession;
  const observe = session.observeWindow;
  session.observeWindow = async request => {
    session.observeWindow = observe;
    return productionTextObstruction('read unavailable');
  };
  await app.key('i');
  const [first] = await app.key('x');
  await app.key('y');
  const refused = await first();
  assert.equal(refused.result.kind, 'obstructed');
  await applyWorkspaceMessage(app, refused);
  assert.deepEqual(app.model.editor.lines, ['xy']);
  assert.equal(app.model.queuedInput, undefined);
});

test('Left after the first pending insertion moves from its settled cursor', async () => {
  const app = await open(['']);
  await app.key('i');
  const [first] = await app.key('a');
  await app.key('left');
  await app.key('b');
  await applyWorkspaceMessage(app, await first());
  assert.deepEqual(app.model.editor.lines, ['ba']);
});

for (const [command, expected] of [
  ['cw', ['hi def']],
  ['cc', ['hi']],
  ['o', ['abc def', 'hi']],
]) {
  test(`typing before ${command} settles uses its pending insert mode`, async () => {
    const app = await open(['abc def']);
    for (const key of command.slice(0, -1)) await app.key(key);
    const [first] = await app.key(command.at(-1));
    await app.key('h');
    await app.key('i');
    await applyWorkspaceMessage(app, await first());
    assert.deepEqual(app.model.editor.lines, expected);
    assert.equal(app.model.queuedInput, undefined);
  });
}
