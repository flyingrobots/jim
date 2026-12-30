import assert from 'node:assert/strict';
import test from 'node:test';
import { createWebEchoHost } from '../tests/support/web-echo-host.ts';
import { createWorkspaceEchoAppHarness, productionTextObstruction } from './workspace-echo-app-harness.mjs';
import { applyWorkspaceMessage } from './workspace-echo-test-utils.mjs';
import { importDist } from './workspace-helpers.mjs';

const SOURCE_FILE = Object.freeze({ fileName: 'notes.ts', filePath: '/repo/notes.ts' });
const MARKDOWN_FILE = Object.freeze({ fileName: 'notes.md', filePath: '/repo/notes.md' });
const SOURCE_LINE_COUNT = 80;
const SOURCE_LINES = Object.freeze(
  Array.from({ length: SOURCE_LINE_COUNT }, (_, row) => `export const row${row} = ${row};`),
);
const CURSOR_ROW = 30;
const SHORT_SOURCE_LINES = Object.freeze(SOURCE_LINES.slice(0, 3));
const GROWN_ROWS = 12;
const WIDENED_COLUMNS = 10;
const PREVIEW_TOGGLE_KEY = 'f3';

test('growing the workspace viewport requests source highlights for the newly visible rows', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE);
  const before = workspace.visibleSourceRange();

  await workspace.grow();

  assert.deepEqual(workspace.visibleSourceRange(), grownRange(before));
  assert.deepEqual(workspace.requestedRanges(), [grownRange(before)]);
  assert.equal(workspace.model.sourceHighlightLoading, false);
  assert.equal(workspace.model.sourceHighlight, workspace.lastReading());
});

test('widening the workspace keeps the visible source rows and their highlights', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE);
  const before = workspace.visibleSourceRange();
  const { columns, sourceHighlight: highlight } = workspace.model;
  assert.notEqual(highlight, undefined);

  await workspace.resize({ columns: columns + WIDENED_COLUMNS });

  assert.equal(workspace.model.columns, columns + WIDENED_COLUMNS);
  assert.deepEqual(workspace.visibleSourceRange(), before);
  assert.deepEqual(workspace.requestedRanges(), []);
  assert.equal(workspace.model.sourceHighlight, highlight);
});

test('growing or shrinking below the last source row keeps the highlights of a short file', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE, SHORT_SOURCE_LINES);
  const { rows, sourceHighlight: highlight } = workspace.model;
  const before = workspace.visibleSourceRange();
  assert.notEqual(highlight, undefined);

  await workspace.grow();

  assert.deepEqual(workspace.visibleSourceRange(), grownRange(before));
  assert.deepEqual(workspace.requestedRanges(), []);
  assert.equal(workspace.model.sourceHighlight, highlight);

  await workspace.resize({ rows });

  assert.deepEqual(workspace.visibleSourceRange(), before);
  assert.deepEqual(workspace.requestedRanges(), []);
  assert.equal(workspace.model.sourceHighlight, highlight);
});

test('shrinking with the cursor at the top hides the last rows and keeps the highlights', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE, SOURCE_LINES, 0);
  const { rows, sourceHighlight: highlight } = workspace.model;
  const before = workspace.visibleSourceRange();
  assert.notEqual(highlight, undefined);

  await workspace.resize({ rows: rows - 1 });

  assert.deepEqual(workspace.visibleSourceRange(), { ...before, lineCount: before.lineCount - 1 });
  assert.deepEqual(workspace.requestedRanges(), []);
  assert.equal(workspace.model.sourceHighlight, highlight);
});

test('shrinking the workspace over a long file keeps the highlights of the rows still shown', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE);
  const { rows, sourceHighlight: highlight } = workspace.model;
  const before = workspace.visibleSourceRange();
  assert.notEqual(highlight, undefined);

  await workspace.resize({ rows: rows - 1 });

  assert.equal(workspace.visibleSourceRange().lineCount, before.lineCount - 1);
  assert.deepEqual(workspace.requestedRanges(), []);
  assert.equal(workspace.model.sourceHighlight, highlight);

  await workspace.resize({ rows });

  assert.equal(workspace.visibleSourceRange().lineCount, before.lineCount);
  assert.deepEqual(workspace.requestedRanges(), [workspace.visibleSourceRange()]);
});

test('shrinking until the view scrolls keeps the highlights, since no new row appears', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE);
  const { rows, sourceHighlight: highlight } = workspace.model;
  const before = workspace.visibleSourceRange();

  await workspace.resize({ rows: Math.ceil(rows / 2) });

  assert.ok(workspace.visibleSourceRange().startLine > before.startLine, 'the view scrolled to keep the cursor');
  assert.deepEqual(workspace.requestedRanges(), []);
  assert.equal(workspace.model.sourceHighlight, highlight);
});

test('a resize that scrolls back up to the cursor requests the rows above', async () => {
  const { ViewModes } = await importDist('app', 'workspace', 'view-mode.js');
  const workspace = await openedWorkspace(MARKDOWN_FILE);
  await workspace.key(PREVIEW_TOGGLE_KEY);
  while (workspace.visibleSourceRange().startLine <= CURSOR_ROW) {
    await workspace.key('j');
  }
  await workspace.key(PREVIEW_TOGGLE_KEY);
  assert.equal(workspace.model.viewMode, ViewModes.Source);
  const scrolled = workspace.visibleSourceRange();
  assert.ok(scrolled.startLine > CURSOR_ROW, 'the preview left the cursor above the view');
  const requested = workspace.requestedRanges().length;

  await workspace.resize({ rows: workspace.model.rows - 1 });

  const returned = workspace.visibleSourceRange();
  assert.equal(returned.startLine, CURSOR_ROW);
  assert.deepEqual(workspace.requestedRanges().slice(requested), [returned]);
});

test('growing a workspace without an active editor requests no source highlights', async () => {
  const workspace = await sourceWorkspace(SOURCE_FILE);
  const rows = workspace.model.rows;

  await workspace.grow();

  assert.equal(workspace.model.editor, undefined);
  assert.equal(workspace.model.rows, rows + GROWN_ROWS);
  assert.deepEqual(workspace.requestedRanges(), []);
});

test('a resize requests no source highlights until the admitted head has been read back', async () => {
  const workspace = await openedWorkspace(SOURCE_FILE);
  const before = workspace.visibleSourceRange();
  const readBack = await workspace.admitEditWithoutReadBack();

  await workspace.grow();

  assert.deepEqual(workspace.visibleSourceRange(), grownRange(before));
  assert.deepEqual(workspace.requestedRanges(), []);

  await workspace.settle(readBack);
  const shownAtReadBack = workspace.visibleSourceRange();
  assert.deepEqual(workspace.requestedRanges(), [shownAtReadBack]);
  await workspace.grow();

  const readBackRange = workspace.visibleSourceRange();
  assert.notEqual(readBackRange.headId, before.headId);
  assert.deepEqual(readBackRange, { ...grownRange(grownRange(before)), headId: readBackRange.headId });
  assert.deepEqual(workspace.requestedRanges(), [shownAtReadBack, readBackRange]);
});

test('a Markdown preview requests the grown source range only after returning to source', async () => {
  const { ViewModes } = await importDist('app', 'workspace', 'view-mode.js');
  const workspace = await openedWorkspace(MARKDOWN_FILE);
  const before = workspace.visibleSourceRange();
  await workspace.key(PREVIEW_TOGGLE_KEY);
  assert.equal(workspace.model.viewMode, ViewModes.Preview);

  await workspace.grow();

  assert.deepEqual(workspace.requestedRanges(), []);

  await workspace.key(PREVIEW_TOGGLE_KEY);

  assert.equal(workspace.model.viewMode, ViewModes.Source);
  assert.deepEqual(workspace.requestedRanges(), [grownRange(before)]);
});

function grownRange(range) {
  return { ...range, lineCount: range.lineCount + GROWN_ROWS };
}

async function openedWorkspace(file, lines = SOURCE_LINES, cursorRow = CURSOR_ROW) {
  const workspace = await sourceWorkspace(file, lines);
  await workspace.open(cursorRow);
  return workspace;
}

async function sourceWorkspace(file, lines = SOURCE_LINES) {
  const [viewport, runtimeModule, session] = await Promise.all([
    importDist('app', 'workspace', 'viewport.js'),
    importDist('app', 'workspace', 'runtime.js'),
    importDist('adapters', 'workspace-production-text-session.js'),
  ]);
  const highlighter = recordingSourceHighlighter();
  const text = interruptibleReadBack(session.createWorkspaceProductionTextSession(createWebEchoHost()));
  const harness = await createWorkspaceEchoAppHarness({
    ...file,
    hostLines: lines,
    productionTextSession: text.session,
    sourceHighlighter: highlighter.port,
  });
  const settle = async (commands) => {
    for (const command of commands) {
      const message = await command();
      if (message != null) {
        await applyWorkspaceMessage(harness, message);
      }
    }
  };
  const key = async (name, modifiers) => settle(await harness.key(name, modifiers));
  const resize = (size) => applyWorkspaceMessage(harness, {
    type: runtimeModule.WorkspaceInputMessageTypes.Resize,
    columns: size.columns ?? harness.model.columns,
    rows: size.rows ?? harness.model.rows,
  });
  return {
    get model() {
      return harness.model;
    },
    key,
    resize,
    settle,
    grow: () => resize({ rows: harness.model.rows + GROWN_ROWS }),
    requestedRanges: highlighter.requestedRanges,
    lastReading: highlighter.lastReading,
    visibleSourceRange: () => ({
      path: file.filePath,
      headId: harness.model.textAuthority.cache.projection.basisHeadId,
      startLine: harness.model.editor.scrollRow,
      lineCount: viewport.editorViewport(harness.model).height,
    }),
    async open(cursorRow) {
      await key('enter');
      for (let row = 0; row < cursorRow; row += 1) {
        await key('j');
      }
      highlighter.forgetRequests();
    },
    async admitEditWithoutReadBack() {
      text.failReadBack();
      await key('i');
      const [edit] = await harness.key('X', { shift: true });
      const { commands } = await harness.run(edit);
      text.restoreReadBack();
      highlighter.forgetRequests();
      return commands;
    },
  };
}

function interruptibleReadBack(session) {
  let failing = false;
  return {
    session: {
      ...session,
      observeWindow: async (request) => (
        failing ? productionTextObstruction('read-back failed') : session.observeWindow(request)
      ),
    },
    failReadBack() {
      failing = true;
    },
    restoreReadBack() {
      failing = false;
    },
  };
}

function recordingSourceHighlighter() {
  let requests = [];
  let readings = [];
  return {
    port: {
      highlight: async (input) => {
        const reading = { path: input.path, partial: false, spans: [], projection: input.projection };
        requests = [...requests, input];
        readings = [...readings, reading];
        return reading;
      },
    },
    forgetRequests() {
      requests = [];
    },
    requestedRanges: () => requests.map(({ path, headId, startLine, lineCount }) => ({ path, headId, startLine, lineCount })),
    lastReading: () => readings.at(-1),
  };
}
