import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function openLine(line) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const productionTextSession = createWorkspaceProductionTextSession(createEchoWasmHost(echo));
  return openedHarness({ hostLines: [line], productionTextSession });
}

test('browser gUw replaces a Deseret letter sharing the same high surrogate', async () => {
  const harness = await openLine('𐐨 x');
  for (const key of 'gUw') {
    await harness.runAll(await harness.key(key, { shift: key === 'U' }));
  }
  assert.deepEqual(harness.model.editor.lines, ['𐐀 x']);
});

test('a shared low surrogate stays inside the replacement before an unchanged suffix', async () => {
  const { planWorkspaceTextReplaceTransition } = await importDist('app', 'workspace', 'workspace-text-edit-planner.js');
  const { editor } = (await openLine('é𐐀 x')).model;
  const replacement = 'word \u{10800}';
  const plan = planWorkspaceTextReplaceTransition(editor, { ...editor, lines: ['é' + replacement + ' x'] });
  assert.equal(plan.startByte.value, 2);
  assert.equal(plan.endByte.value, 6);
  assert.equal(plan.insertText, replacement);
});
