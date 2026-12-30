import assert from 'node:assert/strict';
import test from 'node:test';
import { openFileDrawerIndex, twoFileHarness } from './workspace-echo-test-utils.mjs';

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

async function graftWorkspace() {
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
  return {
    get model() {
      return harness.model;
    },
    graftReads: () => graftReads,
    highlighted: () => highlighted,
    runAll: (commands) => harness.runAll(commands),
    startGraftDrawer,
    toggleGraftDrawer: async () => harness.runAll(await startGraftDrawer()),
    async open(index) {
      await openFileDrawerIndex(harness, index);
      await harness.runAll(await harness.key('enter'));
    },
  };
}
