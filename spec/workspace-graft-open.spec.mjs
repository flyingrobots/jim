import assert from 'node:assert/strict';
import test from 'node:test';
import { setImmediate as waitForTurn } from 'node:timers/promises';
import { openFileDrawerIndex, twoFileHarness } from './workspace-echo-test-utils.mjs';
import { importDist } from './workspace-helpers.mjs';

const FIRST_PATH = '/repo/a.txt';
const SECOND_PATH = '/repo/b.txt';
const FIRST_INDEX = 0;
const SECOND_INDEX = 1;

test('opening a file with the Graft drawer closed reads no Graft data and still highlights the source', async () => {
  const workspace = await graftWorkspace();

  await workspace.open(FIRST_INDEX);

  assert.equal(workspace.model.editor.path, FIRST_PATH);
  assert.deepEqual(workspace.graftReads(), []);
  assert.equal(workspace.model.graftLoading, false);
  assert.deepEqual(workspace.highlighted(), [FIRST_PATH]);
  assert.equal(workspace.model.sourceHighlight.path, FIRST_PATH);
});

test('opening the Graft drawer later loads the selected buffer', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.open(SECOND_INDEX);
  assert.deepEqual(workspace.graftReads(), []);

  await workspace.toggleGraftDrawer();

  assert.equal(workspace.model.graftDrawerOpen, true);
  assert.deepEqual(workspace.graftReads(), [SECOND_PATH]);
  assert.equal(workspace.model.graftInfo.path, SECOND_PATH);
});

test('an open Graft drawer updates for each newly opened file', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.toggleGraftDrawer();

  await workspace.open(SECOND_INDEX);

  assert.deepEqual(workspace.graftReads(), [FIRST_PATH, SECOND_PATH]);
  assert.equal(workspace.model.graftInfo.path, SECOND_PATH);
});

test('an open Graft drawer updates for a buffer first opened while the drawer was closed', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.open(SECOND_INDEX);
  await workspace.toggleGraftDrawer();

  await workspace.open(FIRST_INDEX);

  assert.equal(workspace.model.editor.path, FIRST_PATH);
  assert.equal(workspace.model.graftInfo?.path, FIRST_PATH);
  assert.equal(workspace.model.graftLoading, false);
});

test('a Graft read still running when the drawer closes cannot describe the next opened file', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  const late = await workspace.startGraftDrawer();
  await workspace.toggleGraftDrawer();
  assert.equal(workspace.model.graftDrawerOpen, false);
  await workspace.open(SECOND_INDEX);

  await workspace.runAll(late);

  assert.deepEqual(workspace.graftReads(), [FIRST_PATH]);
  assert.equal(workspace.model.editor.path, SECOND_PATH);
  assert.equal(workspace.model.graftInfo, undefined);
});

test('switching to an open buffer with the Graft drawer closed reads no Graft data', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.open(SECOND_INDEX);

  await workspace.open(FIRST_INDEX);

  assert.equal(workspace.model.editor.path, FIRST_PATH);
  assert.deepEqual(workspace.graftReads(), []);
});

test('returning to a buffer before the other one has its Graft data keeps the drawer on the visible file', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.open(SECOND_INDEX);
  await workspace.toggleGraftDrawer();
  const late = await workspace.startOpen(FIRST_INDEX);
  await workspace.open(SECOND_INDEX);

  await workspace.runAll(late);

  assert.equal(workspace.model.editor.path, SECOND_PATH);
  assert.equal(workspace.model.graftInfo.path, SECOND_PATH);
});

test('leaving a newly opened file before it has its Graft data keeps the drawer on the visible file', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.toggleGraftDrawer();
  const release = workspace.holdGraftReads();
  const opening = workspace.open(SECOND_INDEX);
  while (workspace.graftReads().at(-1) !== SECOND_PATH) await waitForTurn();
  await workspace.open(FIRST_INDEX);

  release();
  await opening;

  assert.equal(workspace.model.editor.path, FIRST_PATH);
  assert.equal(workspace.model.graftInfo.path, FIRST_PATH);
});

for (const destination of [FIRST_INDEX, SECOND_INDEX]) {
  test(`opening file ${destination} during a manual Graft refresh does not bring back the old data`, async () => {
    const workspace = await graftWorkspace();
    await workspace.open(FIRST_INDEX);
    await workspace.toggleGraftDrawer();
    const stale = workspace.model.graftInfo;
    const refresh = await workspace.startGraftRefresh();

    await workspace.open(destination);
    await workspace.runAll(refresh);
    await workspace.open(FIRST_INDEX);

    assert.equal(workspace.model.graftInfo.path, FIRST_PATH);
    assert.notEqual(workspace.model.graftInfo, stale);
    assert.equal(workspace.model.graftLoading, false);
  });
}

test('a file left during a Graft refresh shows its accepted data until the drawer reads it again', async () => {
  const workspace = await graftWorkspace();
  await workspace.open(FIRST_INDEX);
  await workspace.toggleGraftDrawer();
  const accepted = workspace.model.graftInfo;
  const refresh = await workspace.startGraftRefresh();
  await workspace.toggleGraftDrawer();
  await workspace.open(SECOND_INDEX);
  await workspace.runAll(refresh);

  await workspace.open(FIRST_INDEX);
  assert.equal(workspace.model.graftInfo, accepted);
  await workspace.toggleGraftDrawer();

  assert.equal(workspace.model.graftInfo.path, FIRST_PATH);
  assert.notEqual(workspace.model.graftInfo, accepted);
  assert.equal(workspace.model.graftLoading, false);
});

async function graftWorkspace() {
  let held = Promise.resolve();
  const graftReads = [];
  const highlighted = [];
  const graftInfo = ({ filePath, dirty }) => ({
    path: filePath, relativePath: filePath, dirty, outlineItems: [], changeLines: [],
  });
  const harness = await twoFileHarness({
    readings: ['text'],
    graftSession: {
      loadGraftInfo: async (request) => {
        graftReads.push(request.filePath);
        await held;
        return graftInfo(request);
      },
      failedGraftInfo: graftInfo,
      closeConnection: async () => undefined,
    },
    sourceHighlighter: {
      highlight: async ({ path, projection }) => {
        highlighted.push(path);
        return { path, partial: false, spans: [], projection };
      },
    },
  });
  const startGraftDrawer = () => harness.key('g', { ctrl: true });
  const startOpen = async (index) => {
    await openFileDrawerIndex(harness, index);
    return harness.key('enter');
  };
  return {
    get model() {
      return harness.model;
    },
    graftReads: () => graftReads,
    highlighted: () => highlighted,
    runAll: (commands) => harness.runAll(commands),
    startGraftDrawer,
    async startGraftRefresh() {
      const { FocusPanes } = await importDist('ui', 'panel-focus.js');
      harness.setModel({ ...harness.model, focusPane: FocusPanes.Graft });
      return harness.key('r');
    },
    startOpen,
    holdGraftReads() {
      let release;
      held = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    toggleGraftDrawer: async () => harness.runAll(await startGraftDrawer()),
    open: async (index) => harness.runAll(await startOpen(index)),
  };
}
