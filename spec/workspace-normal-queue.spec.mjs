import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness, applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';
import { productionTextObstruction } from './workspace-echo-app-harness.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function open(hostLines = ['abc']) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  return openedHarness({ hostLines, productionTextSession });
}

for (const [keys, expected, mode] of [
  [['x'], 'c', 'normal'],
  [['l', 'x'], 'b', 'normal'],
  [['i', 'q', 'z'], 'qzbc', 'insert'],
  [['i', 'z', 'escape', 'x'], 'bc', 'normal'],
  [['c', 'w', 'z'], 'z', 'insert'],
]) {
  test(`rapid x then ${keys.join(' ')} uses admitted text and mode`, async () => {
    const app = await open();
    const [first] = await app.key('x');
    for (const key of keys) assert.deepEqual(await app.key(key), []);
    await applyWorkspaceMessage(app, await first());
    assert.deepEqual(app.model.editor.lines, [expected]);
    assert.equal(app.model.editor.mode, mode);
    assert.equal(app.model.queuedInput, undefined);
  });
}

test('refused Normal deletion cancels dependent input and save', async () => {
  const app = await openedHarness({ readings: ['abc'], editObstruction: productionTextObstruction('refused') });
  const [first] = await app.key('x');
  await app.key('x');
  await app.key('s', { ctrl: true });
  assert.ok(app.model.queuedInput);
  await applyWorkspaceMessage(app, await first());
  assert.equal(app.calls.delete.length + app.calls.replace.length, 1);
  assert.deepEqual(app.model.editor.lines, ['abc']);
  assert.equal(app.model.queuedInput, undefined);
  assert.deepEqual(app.savedFiles, []);
});

test('a drawer still owns its keys while queued Normal edits settle', async () => {
  const app = await open();
  const [first] = await app.key('x');
  await app.key('x');
  await app.key('b', { ctrl: true });
  await app.key('/');
  await app.key('x');
  await applyWorkspaceMessage(app, await first());
  assert.equal(app.model.focusPane, 'files');
  assert.equal(app.model.fileSearch.input, 'x');
  assert.deepEqual(app.model.editor.lines, ['c']);
});

for (const save of ['Ctrl-S', ':w']) {
  test(`rapid ${save} after xx exports only the second admitted head`, async () => {
    const app = await openedHarness({ readings: ['abc', 'bc', 'c'], exportText: 'c' });
    const [first] = await app.key('x');
    await app.key('x');
    if (save === 'Ctrl-S') await app.key('s', { ctrl: true });
    else for (const key of [':', 'w', 'enter']) await app.key(key);
    assert.deepEqual(app.savedFiles, []);
    await applyWorkspaceMessage(app, await first());
    assert.deepEqual(app.model.editor.lines, ['c']);
    assert.equal(app.calls.export.length, 1);
    assert.equal(app.calls.export[0].basisHeadId, app.model.textAuthority.cache.textBasis.basisHeadId);
    assert.deepEqual(app.savedFiles.map(file => file.lines), [['c']]);
  });
}

test('Normal Ctrl-S requests the final WASM head even without browser snapshot support', async () => {
  const app = await open();
  const requested = [];
  const session = app.productionTextSession;
  const snapshot = session.exportSnapshot;
  session.exportSnapshot = request => {
    requested.push(request.basisHeadId);
    return snapshot(request);
  };
  const [first] = await app.key('x');
  await app.key('x');
  await app.key('s', { ctrl: true });
  await applyWorkspaceMessage(app, await first());
  assert.deepEqual(app.model.editor.lines, ['c']);
  assert.deepEqual(requested, [app.model.textAuthority.cache.textBasis.basisHeadId]);
});

test('Normal quit confirmation still receives live keys during a pending edit', async () => {
  const app = await open();
  const [first] = await app.key('x');
  await app.key('q');
  assert.equal(app.model.quitConfirmOpen, true);
  await app.key('escape');
  assert.equal(app.model.quitConfirmOpen, false);
  await applyWorkspaceMessage(app, await first());
  assert.deepEqual(app.model.editor.lines, ['bc']);
});

test('a pending register prefix consumes q before the global quit shortcut', async () => {
  const app = await open();
  await app.key('"');
  await app.key('q');
  assert.equal(app.model.quitConfirmOpen, false);
  for (const key of 'yy') await app.runAll(await app.key(key));
  assert.equal(app.model.editor.registers.q.text, 'abc');
  await app.key('q');
  assert.equal(app.model.quitConfirmOpen, true);
});

test('Ctrl-C still forces quit during a register selection', async () => {
  const app = await open();
  await app.key('"');
  assert.equal((await app.key('c', { ctrl: true })).length, 1);
  assert.equal(app.model.quitConfirmOpen, false);
});

test('Ctrl-C emits the quit command even while confirmation owns the keyboard', async () => {
  const { quit } = await import('@flyingrobots/bijou-tui');
  const app = await open();
  await app.key('q');
  assert.equal(app.model.quitConfirmOpen, true);
  const commands = await app.key('c', { ctrl: true });
  assert.equal(commands.length, 1);
  assert.equal(await commands[0](), await quit()());
  assert.equal(app.model.quitConfirmOpen, false);
});

test('x after a register prefix selects register x until the command arrives', async () => {
  const app = await open();
  const request = app.model.textRequestId;
  for (const key of '"x') assert.deepEqual(await app.key(key), []);
  assert.deepEqual(app.model.editor.pendingVimKeys, ['"', 'x']);
  for (const key of 'yy') await app.runAll(await app.key(key));
  assert.equal(app.model.editor.registers.x.text, 'abc');
  assert.equal(app.model.textRequestId, request);
  assert.deepEqual(app.model.editor.lines, ['abc']);
});

test('x names a mark and jumps to it without submitting a deletion', async () => {
  const app = await open(['abc', 'def']);
  const request = app.model.textRequestId;
  for (const key of "mxj'x") assert.deepEqual(await app.key(key), []);
  assert.equal(app.model.editor.cursorRow, 0);
  assert.equal(app.model.editor.marks.x.row, 0);
  assert.equal(app.model.textRequestId, request);
  assert.deepEqual(app.model.editor.lines, ['abc', 'def']);
});

test('an invalid dx clears the chord and only the following standalone x deletes', async () => {
  const app = await open();
  for (const key of 'dx') assert.deepEqual(await app.key(key), []);
  assert.equal(app.model.editor.pendingVimKeys, undefined);
  await app.runAll(await app.key('x'));
  assert.deepEqual(app.model.editor.lines, ['bc']);
  assert.equal(app.model.editor.register.text, 'a');
});

test('a register named x can receive an x deletion', async () => {
  const app = await open(['🙂abc']);
  for (const key of '"xx') await app.runAll(await app.key(key));
  assert.deepEqual(app.model.editor.lines, ['abc']);
  assert.equal(app.model.editor.registers.x.text, '🙂');
});

test('guw lowercases through Echo while standalone history keys remain suppressed', async () => {
  const app = await open(['ABC DEF']);
  for (const key of 'guw') await app.runAll(await app.key(key));
  assert.deepEqual(app.model.editor.lines, ['abc DEF']);
  assert.equal(app.model.editor.pendingVimKeys, undefined);
  assert.deepEqual(await app.key('u'), []);
  assert.deepEqual(await app.key('r', { ctrl: true }), []);
  assert.deepEqual(app.model.editor.lines, ['abc DEF']);
});

test('u names a register and a mark when the pending chord owns it', async () => {
  const app = await open(['abc', 'def']);
  for (const key of '"uyy') await app.runAll(await app.key(key));
  assert.equal(app.model.editor.registers?.u?.text, 'abc');
  for (const key of "muj'u") await app.runAll(await app.key(key));
  assert.equal(app.model.editor.marks?.u?.row, 0);
  assert.equal(app.model.editor.cursorRow, 0);
});
