import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { importDist } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-echo-test-utils.mjs';

test('dG on an initial production reading deletes the suffix beyond the default aperture', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const edits = [];
  const host = createWebEchoHost((_, text) => edits.push(text.length));
  const productionTextSession = createWorkspaceProductionTextSession(host);
  const text = 'a'.repeat(1048576) + 'TAIL';
  const app = await openedHarness({ hostLines: [text], productionTextSession });
  await app.runAll(await app.key('d'));
  await app.runAll(await app.key('G', { shift: true }));
  assert.deepEqual(edits, [0]);
});

test('a host returning only a prefix cannot install a planning snapshot', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const host = createWebEchoHost();
  const productionTextSession = createWorkspaceProductionTextSession({
    ...host,
    observeWindow: request => host.observeWindow({ ...request, endByte: 2 }),
  });
  const app = await openedHarness({ hostLines: ['abcdef'], productionTextSession });
  assert.equal(app.model.textAuthority.kind, 'obstructed');
  assert.equal(app.model.editor, undefined);
});
