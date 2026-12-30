import assert from 'node:assert/strict';
import test from 'node:test';
import { FIRST_PATH, SECOND_PATH, FIRST_INDEX, SECOND_INDEX, MARKDOWN_INDEX, highlightedWorkspace } from './source-highlight-workspace.mjs';
import { importDist } from './workspace-helpers.mjs';

const BURST_LENGTH = 4;
const MARGIN_ROWS = 60;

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
  assert.deepEqual(workspace.shownRange(), visited[0], 'the rows it covers keep their colours meanwhile');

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

for (const { name, keys } of [
  { name: 'G', keys: [['G', { shift: true }]] },
  { name: 'j past the bottom edge', keys: Array.from({ length: 30 }, () => ['j']) },
  { name: 'Page Down', keys: [['pagedown']] },
]) {
  test(`scrolling with ${name} highlights the rows it reveals, one request at a time`, async () => {
    const workspace = await highlightedWorkspace();
    const before = workspace.viewport().startLine;
    for (const key of keys) {
      await workspace.key(...key);
      assert.ok(workspace.provider.waiting() <= 1);
    }
    assert.ok(workspace.viewport().startLine > before);

    await workspace.finishAll();

    workspace.assertHighlighted();
  });
}

test('leaving the Markdown preview from any control highlights a source whose burst was interrupted', async () => {
  const { ViewModes } = await importDist('app', 'workspace', 'view-mode.js');
  const { workspaceSettingsHandlers } = await importDist('app', 'workspace', 'settings.js');
  const workspace = await highlightedWorkspace();
  await workspace.activate(MARKDOWN_INDEX);
  await workspace.finishAll();
  workspace.scroll();
  workspace.scroll();
  await workspace.key('f3');
  await workspace.finishAll();
  assert.equal(workspace.model.viewMode, ViewModes.Preview);

  workspace.apply((model) => workspaceSettingsHandlers().toggleMarkdownPreview(model)[0]);
  await workspace.finishAll();

  assert.equal(workspace.model.viewMode, ViewModes.Source);
  workspace.assertHighlighted();
});

test('an edit that lands behind the Markdown preview requests nothing until the source is shown', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(MARKDOWN_INDEX);
  await workspace.finishAll();
  const edit = await workspace.press('x');
  await workspace.key('f3');
  const requests = workspace.requested().length;

  await workspace.run(edit);

  assert.equal(workspace.requested().length, requests);
  await workspace.key('f3');
  await workspace.finishAll();
  workspace.assertHighlighted();
});

test('hiding the footer highlights the revealed row of the shown file and of a hidden one', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(SECOND_INDEX);
  await workspace.finishAll();
  const { lineCount } = workspace.viewport();

  workspace.apply((model) => ({ ...model, footerVisible: !model.footerVisible }));
  await workspace.finishAll();

  assert.ok(workspace.viewport().lineCount > lineCount);
  workspace.assertHighlighted();
  await workspace.activate(FIRST_INDEX);
  await workspace.finishAll();
  workspace.assertHighlighted();
});

test('a file scrolled in its Markdown preview is highlighted when it is shown again', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(MARKDOWN_INDEX);
  await workspace.finishAll();
  await workspace.key('f3');
  await workspace.key('pagedown');
  await workspace.activate(FIRST_INDEX);
  await workspace.finishAll();

  await workspace.activate(MARKDOWN_INDEX);
  await workspace.finishAll();

  assert.ok(workspace.viewport().startLine > 0);
  workspace.assertHighlighted();
});

test('scrolling keeps the colours of the rows still shown until the new ones arrive', async () => {
  const workspace = await highlightedWorkspace();
  const before = workspace.viewport();

  workspace.scroll();

  assert.equal(workspace.provider.waiting(), 1);
  assert.deepEqual(workspace.shownRange(), before);
});

test('a highlighter with a margin is asked again only once half of the margin is used', async () => {
  const workspace = await highlightedWorkspace({ marginRows: MARGIN_ROWS });
  const { lineCount } = workspace.viewport();

  while (workspace.requested().length === 0) {
    assert.ok(workspace.viewport().startLine <= MARGIN_ROWS, 'the next rows are requested before the margin ends');
    await workspace.key('pagedown');
  }

  const { startLine } = workspace.viewport();
  assert.ok(startLine > MARGIN_ROWS / 2);
  assert.equal(workspace.requested().length, 1);
  const [asked] = workspace.requested();
  assert.equal(asked.startLine, Math.max(0, startLine - MARGIN_ROWS));
  assert.equal(asked.startLine + asked.lineCount, startLine + lineCount + MARGIN_ROWS);
  assert.notEqual(workspace.shownRange(), undefined, 'colours stay while the next rows are requested');
  await workspace.finishAll();
  assert.equal(workspace.requested().length, 1);
});

test('wheeling at the top of a file repeats neither a highlight nor a failed request', async () => {
  const workspace = await highlightedWorkspace();
  const highlighted = workspace.shownRange();
  workspace.scrollUp();
  assert.equal(workspace.provider.waiting(), 0);
  assert.deepEqual(workspace.shownRange(), highlighted);

  workspace.scroll();
  await workspace.finishAll();
  workspace.scrollUp();
  await workspace.provider.fail();
  assert.equal(workspace.viewport().startLine, 0);
  workspace.scrollUp();

  assert.equal(workspace.provider.waiting(), 0);
});

for (const failure of ['fail', 'answerUnavailable']) {
  test(`a request for the next rows that ends in ${failure} keeps the colours shown and is not repeated`, async () => {
    const workspace = await highlightedWorkspace({ marginRows: MARGIN_ROWS });
    const highlighted = workspace.shownRange();
    while (workspace.provider.waiting() === 0) await workspace.key('pagedown');

    await workspace.provider[failure]();

    assert.deepEqual(workspace.shownRange(), highlighted);
    workspace.tick();
    assert.equal(workspace.provider.waiting(), 0);
  });
}

test('an idle Markdown preview requests nothing and keeps its model', async () => {
  const workspace = await highlightedWorkspace();
  await workspace.activate(MARKDOWN_INDEX);
  await workspace.finishAll();
  await workspace.key('f3');
  await workspace.key('pagedown');
  const idle = workspace.model;

  workspace.tick();

  assert.equal(workspace.model, idle);
  assert.equal(workspace.provider.waiting(), 0);
});

test('an idle workspace, highlighted or failed, requests nothing and keeps its model', async () => {
  const workspace = await highlightedWorkspace();
  const highlighted = workspace.model;
  workspace.tick();
  assert.equal(workspace.model, highlighted);

  workspace.scroll();
  await workspace.provider.fail();
  const failed = workspace.model;
  workspace.tick();

  assert.equal(workspace.model, failed);
  assert.equal(workspace.provider.waiting(), 0);
});

test('a view waiting for the running request is not asked for again', async () => {
  const workspace = await highlightedWorkspace();
  workspace.scroll();
  workspace.scroll();
  const waiting = workspace.model;

  workspace.tick();

  assert.equal(workspace.model, waiting);
});

test('the same rows need a new highlight once their text has another head or window', async () => {
  const { needsSourceHighlight } = await importDist('app', 'source-highlight-session.js');
  const projection = { basisHeadId: 'head-1', byteRange: { startByte: 0, endByte: 4 } };
  const highlighted = {
    sourceHighlight: { path: FIRST_PATH, partial: false, spans: [] },
    sourceHighlightLoading: false,
    sourceHighlightRequestId: 1,
    sourceHighlightCoverage: { path: FIRST_PATH, basis: projection, startRow: 0, endRow: 1 },
  };
  const needs = (change) => needsSourceHighlight(
    highlighted, { path: FIRST_PATH, lines: ['text'], scrollRow: 0, projection: { ...projection, ...change } }, { height: 1 },
  );

  assert.equal(needs({}), false);
  assert.equal(needs({ basisHeadId: 'head-2' }), true);
  assert.equal(needs({ byteRange: { startByte: 1, endByte: 4 } }), true);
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
