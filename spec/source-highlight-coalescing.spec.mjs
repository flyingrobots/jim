import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as waitForTurn } from 'node:timers/promises';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { createWorkspaceEchoAppHarness } from './workspace-echo-app-harness.mjs';
import { openFileDrawerIndex } from './workspace-echo-test-utils.mjs';
import { importDist } from './workspace-helpers.mjs';

const FIRST_PATH = '/repo/first.ts';
const SECOND_PATH = '/repo/second.ts';
const FIRST_INDEX = 0;
const SECOND_INDEX = 1;
const LINES = Object.freeze(Array.from({ length: 200 }, (_, row) => `export const row${row} = ${row};`));
const BURST_LENGTH = 4;
const GROWN_ROWS = 12;

test('a scroll burst runs one highlight at a time and then highlights the newest viewport', async () => {
  const workspace = await highlightedWorkspace();

  const visited = [];
  for (let step = 0; step < BURST_LENGTH; step += 1) {
    workspace.scroll();
    visited.push(workspace.viewport());
  }

  assert.equal(new Set(visited.map(({ startLine }) => startLine)).size, BURST_LENGTH);
  assert.deepEqual(workspace.requested(), [visited[0]]);

  await workspace.provider.finish();

  assert.deepEqual(workspace.requested(), [visited[0], visited.at(-1)]);
  assert.equal(workspace.model.sourceHighlight, undefined, 'the superseded viewport is not published');

  await workspace.provider.finish();

  assert.equal(workspace.provider.waiting(), 0);
  assert.equal(workspace.requested().length, 2);
  workspace.assertHighlighted();
});

test('a failed highlight during a burst still lets the newest viewport be highlighted', async () => {
  const workspace = await highlightedWorkspace();
  workspace.scroll();
  workspace.scroll();

  await workspace.provider.fail();

  assert.deepEqual(workspace.requested().at(-1), workspace.viewport());
  await workspace.provider.finish();
  workspace.assertHighlighted();
});

test('a failed highlight with nothing pending leaves the next scroll free to request', async () => {
  const workspace = await highlightedWorkspace();
  workspace.scroll();
  await workspace.provider.fail();
  assert.equal(workspace.provider.waiting(), 0);

  workspace.scroll();

  assert.equal(workspace.provider.waiting(), 1);
  await workspace.provider.finish();
  workspace.assertHighlighted();
});

test('growing the workspace during a pending highlight ends with the grown viewport highlighted', async () => {
  const workspace = await highlightedWorkspace();
  workspace.scroll();
  workspace.grow();
  assert.equal(workspace.requested().length, 1);

  await workspace.provider.finish();

  assert.deepEqual(workspace.requested().at(-1), workspace.viewport());
  await workspace.provider.finish();
  workspace.assertHighlighted();
});

test('opening another file during a pending highlight ends with that file highlighted', async () => {
  const workspace = await highlightedWorkspace();
  workspace.scroll();
  workspace.scroll();
  await workspace.activate(SECOND_INDEX);
  assert.equal(workspace.viewport().path, SECOND_PATH);
  assert.equal(workspace.requested().length, 1);

  await workspace.provider.finish();
  await workspace.provider.finish();

  assert.equal(workspace.provider.waiting(), 0);
  workspace.assertHighlighted();
});

test('leaving a buffer and returning during a burst still highlights its newest viewport', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(SECOND_INDEX);
  await workspace.provider.finish();
  await workspace.activate(FIRST_INDEX);
  workspace.scroll();
  workspace.scroll();
  await workspace.activate(SECOND_INDEX);
  await workspace.activate(FIRST_INDEX);
  assert.equal(workspace.viewport().path, FIRST_PATH);

  await workspace.provider.finish();

  assert.deepEqual(workspace.requested().at(-1), workspace.viewport());
  await workspace.provider.finish();
  workspace.assertHighlighted();
});

test('a burst settling after a switch to a highlighted buffer leaves that buffer highlighted', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(SECOND_INDEX);
  await workspace.provider.finish();
  await workspace.activate(FIRST_INDEX);
  workspace.scroll();
  workspace.scroll();
  await workspace.activate(SECOND_INDEX);
  workspace.assertHighlighted();

  await workspace.provider.finish();

  assert.equal(workspace.provider.waiting(), 0);
  workspace.assertHighlighted();
});

for (const scrolls of [1, 2]) {
  test(`switching buffers after ${scrolls} pending scroll(s) leaves both buffers highlighted`, async () => {
    const workspace = await highlightedWorkspace();
    await workspace.activate(SECOND_INDEX);
    await workspace.provider.finish();
    await workspace.activate(FIRST_INDEX);
    for (let step = 0; step < scrolls; step += 1) workspace.scroll();
    await workspace.activate(SECOND_INDEX);

    await workspace.provider.finish();
    workspace.assertHighlighted();

    await workspace.activate(FIRST_INDEX);
    await workspace.provider.finish();
    workspace.assertHighlighted();
  });
}

test('a buffer hidden while the workspace grew is highlighted to its new height when shown', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(SECOND_INDEX);
  await workspace.provider.finish();
  await workspace.activate(FIRST_INDEX);
  workspace.grow();
  await workspace.provider.finish();

  await workspace.activate(SECOND_INDEX);
  await workspace.provider.finish();

  workspace.assertHighlighted();
});

test('a burst that settles while the Markdown preview is shown requests nothing for the hidden source', async () => {
  const { ViewModes } = await importDist('app', 'workspace', 'view-mode.js');
  const workspace = await highlightedWorkspace();
  workspace.scroll();
  workspace.scroll();
  workspace.showView(ViewModes.Preview);

  await workspace.provider.finish();

  assert.equal(workspace.provider.waiting(), 0);
  assert.equal(workspace.model.sourceHighlightLoading, false);
});

test('a result that arrives after the source was cleared is not published', async () => {
  const { beginSourceHighlightRefresh, reduceSourceHighlightMsg } = await importDist('app', 'source-highlight-session.js');
  const provider = { highlight: async ({ path }) => ({ path, partial: false, spans: [] }) };
  const refresh = (model, editor) => beginSourceHighlightRefresh(model, editor, { height: 1 }, provider, (message) => message);
  const idle = { sourceHighlightLoading: false, sourceHighlightRequestId: 0 };
  const [requested, [command]] = refresh(idle, { path: FIRST_PATH, lines: ['text'], scrollRow: 0 });
  const [cleared] = refresh(requested, undefined);

  const settled = reduceSourceHighlightMsg(cleared, await command());

  assert.equal(settled.sourceHighlight, undefined);
  assert.equal(settled.sourceHighlightInFlightId, undefined);
});

test('an edit admitted during a pending highlight publishes only spans of the new head', async () => {
  const workspace = await highlightedWorkspace();
  const before = workspace.viewport().headId;
  workspace.scroll();
  await workspace.key('i');
  await workspace.key('X', { shift: true });
  assert.notEqual(workspace.viewport().headId, before);

  await workspace.provider.finish();

  assert.equal(workspace.model.sourceHighlight, undefined);
  assert.deepEqual(workspace.requested().at(-1), workspace.viewport());
  await workspace.provider.finish();
  workspace.assertHighlighted();
});

/** A workspace with the first file open and highlighted, and that first request forgotten. */
async function highlightedWorkspace() {
  const [viewport, runtimeModule, session, projection] = await Promise.all([
    importDist('app', 'workspace', 'viewport.js'),
    importDist('app', 'workspace', 'runtime.js'),
    importDist('adapters', 'workspace-production-text-session.js'),
    importDist('app', 'workspace', 'workspace-source-projection.js'),
  ]);
  const provider = deferredHighlighter();
  const harness = await createWorkspaceEchoAppHarness({
    entries: [
      { kind: 'file', name: 'first.ts', path: FIRST_PATH },
      { kind: 'file', name: 'second.ts', path: SECOND_PATH },
    ],
    hostLines: LINES,
    productionTextSession: session.createWorkspaceProductionTextSession(createWebEchoHost()),
    sourceHighlighter: provider.port,
  });
  const { Mouse, Resize } = runtimeModule.WorkspaceInputMessageTypes;
  const running = commandRunner(harness, provider);
  const visibleRange = () => ({
    path: harness.model.editor.path,
    headId: harness.model.textAuthority.cache.projection.basisHeadId,
    startLine: harness.model.editor.scrollRow,
    lineCount: viewport.editorViewport(harness.model).height,
  });
  const workspace = {
    get model() {
      return harness.model;
    },
    provider: {
      waiting: provider.waiting,
      async finish() {
        provider.finish();
        await running.idle();
      },
      async fail() {
        provider.fail();
        await running.idle();
      },
    },
    viewport: visibleRange,
    requested: provider.requested,
    scroll: () => running.update({ type: Mouse, action: 'scroll-down', button: 'none', col: 0, row: 0 }),
    grow: () => running.update({
      type: Resize, columns: harness.model.columns, rows: harness.model.rows + GROWN_ROWS,
    }),
    showView: (viewMode) => harness.setModel({ ...harness.model, viewMode }),
    async key(name, modifiers) {
      running.start(await harness.key(name, modifiers));
      await running.idle();
    },
    async activate(index) {
      await openFileDrawerIndex(harness, index);
      await workspace.key('enter');
      harness.setModel({ ...harness.model, fileDrawerOpen: false, focusPane: 'editor' });
    },
    assertHighlighted() {
      const { model } = harness;
      const shown = projection.sourceHighlightForWorkspaceProjection(model, model.editor.path);
      assert.deepEqual(provider.rangeOf(shown), visibleRange());
    },
  };
  await workspace.activate(FIRST_INDEX);
  await workspace.provider.finish();
  workspace.assertHighlighted();
  provider.forgetRequests();
  return workspace;
}

/** Starts commands together, as the app does, so a waiting highlight holds back nothing else. */
function commandRunner(harness, provider) {
  let unfinished = 0;
  const failures = [];
  const start = (commands) => {
    for (const command of commands) {
      unfinished += 1;
      command()
        .then((message) => message != null && update(message))
        .catch((cause) => failures.push(cause))
        .finally(() => {
          unfinished -= 1;
        });
    }
  };
  const update = (message) => {
    const [next, commands] = harness.runtime.update(message, harness.model);
    harness.setModel(next);
    start(commands);
  };
  return {
    start,
    update,
    async idle() {
      while (unfinished !== provider.waiting()) await waitForTurn();
      assert.deepEqual(failures, []);
    },
  };
}

/** Holds each request until the test finishes or fails the oldest one. */
function deferredHighlighter() {
  let requests = [];
  const held = [];
  const ranges = new Map();
  return {
    port: {
      highlight: (input) => new Promise((resolve, reject) => {
        const { path, headId, startLine, lineCount } = input;
        const range = { path, headId, startLine, lineCount };
        const reading = { path, partial: false, spans: [], projection: input.projection };
        ranges.set(reading, range);
        requests = [...requests, range];
        held.push({ resolve: () => resolve(reading), reject });
      }),
    },
    waiting: () => held.length,
    requested: () => requests,
    rangeOf: (reading) => ranges.get(reading),
    forgetRequests() {
      requests = [];
    },
    finish() {
      held.shift().resolve();
    },
    fail() {
      held.shift().reject(new Error('highlighter failed'));
    },
  };
}
