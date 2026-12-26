import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { importDist, mockKeyBindingContext, mockTitleScreenModel } from './workspace-helpers.mjs';

for (const input of ['ttd', 'strand', 'braid']) {
  test(`:${input} identifies Ambyte in the unavailable-operation toast`, async () => {
    const { dispatchWorkspaceCommandLine } = await importDist('app', 'workspace', 'command-line-dispatch.js');
    const titleScreen = await importDist('ui', 'title-screen.js');
    const model = mockTitleScreenModel(titleScreen, {
      commandLine: { active: true, input, cursorIndex: input.length, anchorCursorIndex: 0, selectedCompletionIndex: 0 },
    });

    const [next] = dispatchWorkspaceCommandLine(model, mockKeyBindingContext());

    assert.equal(next.notifications.items.at(-1).message,
      'This command requires an installed generated Ambyte operation and a basis-pinned Echo observation.');
  });
}

test('the production session names Ambyte when an operation awaits migration', async () => {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const session = createWorkspaceProductionTextSession(createWebEchoHost());
  const opened = await session.openBuffer({
    bufferKey: 'schema.graphql', initialText: '', hostBasis: { kind: 'missing' }, atMs: 1,
  });
  assert.equal(opened.kind, 'opened');

  const result = await session.explainRange({ bufferId: opened.bufferId, range: opened.textBasis.byteRange, atMs: 2 });

  assert.equal(result.kind, 'obstructed');
  assert.equal(result.obstruction.issue.message,
    'The current generated Wesley compatibility corridor does not implement this operation. Ambyte migration will add it explicitly.');
});
