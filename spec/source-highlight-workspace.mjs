import assert from 'node:assert/strict';
import { setImmediate as waitForTurn } from 'node:timers/promises';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { createWorkspaceEchoAppHarness } from './workspace-echo-app-harness.mjs';
import { openFileDrawerIndex } from './workspace-echo-test-utils.mjs';
import { importDist } from './workspace-helpers.mjs';

export const FIRST_PATH = '/repo/first.ts';
export const SECOND_PATH = '/repo/second.ts';
const MARKDOWN_PATH = '/repo/third.md';
export const FIRST_INDEX = 0;
export const SECOND_INDEX = 1;
export const MARKDOWN_INDEX = 2;
const LINES = Object.freeze(Array.from({ length: 200 }, (_, row) => `export const row${row} = ${row};`));
const GROWN_ROWS = 12;

/** A workspace with the first file open and highlighted, and that first request forgotten. */
export async function highlightedWorkspace({ marginRows } = {}) {
  const [viewport, runtimeModule, session, projection] = await Promise.all([
    importDist('app', 'workspace', 'viewport.js'),
    importDist('app', 'workspace', 'runtime.js'),
    importDist('adapters', 'workspace-production-text-session.js'),
    importDist('app', 'workspace', 'workspace-source-projection.js'),
  ]);
  const provider = deferredHighlighter(marginRows);
  const harness = await createWorkspaceEchoAppHarness({
    entries: [
      { kind: 'file', name: 'first.ts', path: FIRST_PATH },
      { kind: 'file', name: 'second.ts', path: SECOND_PATH },
      { kind: 'file', name: 'third.md', path: MARKDOWN_PATH },
    ],
    hostLines: LINES,
    productionTextSession: session.createWorkspaceProductionTextSession(createWebEchoHost()),
    sourceHighlighter: provider.port,
  });
  const { Mouse, Resize } = runtimeModule.WorkspaceInputMessageTypes;
  const tick = () => running.update({ type: runtimeModule.WorkspaceMessageTypes.TimeTick, time: harness.model.time });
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
      async answerUnavailable() {
        provider.answerUnavailable();
        await running.idle();
      },
    },
    viewport: visibleRange,
    requested: provider.requested,
    scroll: () => running.update({ type: Mouse, action: 'scroll-down', button: 'none', col: 0, row: 0 }),
    scrollUp: () => running.update({ type: Mouse, action: 'scroll-up', button: 'none', col: 0, row: 0 }),
    grow: () => running.update({
      type: Resize, columns: harness.model.columns, rows: harness.model.rows + GROWN_ROWS,
    }),
    showView: (viewMode) => harness.setModel({ ...harness.model, viewMode }),
    tick,
    /** Applies a model change as an update would, so the runtime reacts to it. */
    apply(change) {
      harness.setModel(change(harness.model));
      tick();
    },
    async finishAll() {
      while (provider.waiting() > 0) await workspace.provider.finish();
    },
    press: (name, modifiers) => harness.key(name, modifiers),
    async run(commands) {
      running.start(commands);
      await running.idle();
    },
    key: async (name, modifiers) => workspace.run(await workspace.press(name, modifiers)),
    async activate(index) {
      await openFileDrawerIndex(harness, index);
      await workspace.key('enter');
      harness.setModel({ ...harness.model, fileDrawerOpen: false, focusPane: 'editor' });
    },
    shownRange() {
      const { model } = harness;
      return provider.rangeOf(projection.sourceHighlightForWorkspaceProjection(model, model.editor.path));
    },
    assertHighlighted: () => assertCovers(workspace.shownRange(), visibleRange()),
  };
  await workspace.activate(FIRST_INDEX);
  await workspace.provider.finish();
  workspace.assertHighlighted();
  provider.forgetRequests();
  return workspace;
}

function assertCovers(highlighted, shown) {
  assert.notEqual(highlighted, undefined);
  assert.equal(highlighted.path, shown.path);
  assert.equal(highlighted.headId, shown.headId);
  assert.ok(highlighted.startLine <= shown.startLine);
  assert.ok(highlighted.startLine + highlighted.lineCount >= shown.startLine + shown.lineCount);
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
function deferredHighlighter(marginRows) {
  let requests = [];
  const held = [];
  const ranges = new Map();
  return {
    port: {
      marginRows,
      highlight: (input) => new Promise((resolve, reject) => {
        const { path, headId, startLine, lineCount } = input;
        const range = { path, headId, startLine, lineCount };
        const reading = { path, partial: false, spans: [], projection: input.projection };
        ranges.set(reading, range);
        requests = [...requests, range];
        held.push({ path, resolve, reading, reject });
      }),
    },
    waiting: () => held.length,
    requested: () => requests,
    rangeOf: (reading) => ranges.get(reading),
    forgetRequests() {
      requests = [];
    },
    finish() {
      const { resolve, reading } = held.shift();
      resolve(reading);
    },
    /** Answers as the real highlighters do when their parser fails. */
    answerUnavailable() {
      const { path, resolve } = held.shift();
      resolve({ path, partial: true, spans: [], notice: 'highlighter failed' });
    },
    fail() {
      held.shift().reject(new Error('highlighter failed'));
    },
  };
}
