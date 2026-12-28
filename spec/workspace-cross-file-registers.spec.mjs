import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { twoFileHarness, openFileDrawerIndex } from './workspace-echo-test-utils.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function openFiles() {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  const hostLinesByPath = new Map([['/repo/a.txt', ['abc', 'second']], ['/repo/b.txt', ['xyz']]]);
  const app = await twoFileHarness({ hostLinesByPath, productionTextSession });
  await app.runFirst(await app.key('enter'));
  return app;
}

async function select(app, index) {
  await openFileDrawerIndex(app, index);
  const commands = await app.key('enter');
  if (commands.length) await app.runFirst(commands);
  assert.equal(app.model.focusPane, 'editor');
  assert.equal(app.model.carriedRegisters, undefined);
}

async function type(app, keys) {
  for (const key of keys) await app.runAll(await app.key(key));
}

for (const [yank, put] of [['yy', 'p'], ['"ayy', '"ap']]) {
  test(`${yank} survives opening a new file before ${put}`, async () => {
    const app = await openFiles();
    await type(app, yank);
    await select(app, 1);
    await type(app, put);
    assert.deepEqual(app.model.editor.lines, ['xyz', 'abc']);
  });
}

test('cached switches use the latest unnamed and named yanks while keeping each cursor local', async () => {
  const app = await openFiles();
  await type(app, 'j"ayy');
  await select(app, 1);
  assert.equal(app.model.editor.cursorRow, 0);
  await type(app, '"byy');
  await select(app, 0);
  assert.equal(app.model.editor.cursorRow, 1);
  await type(app, 'p');
  assert.deepEqual(app.model.editor.lines, ['abc', 'second', 'xyz']);
  await type(app, 'gg"byy');
  await select(app, 1);
  await type(app, '"bp"ap');
  assert.deepEqual(app.model.editor.lines, ['xyz', 'abc', 'second']);
});
