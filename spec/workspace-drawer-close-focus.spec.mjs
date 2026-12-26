import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';

async function load() {
  await ensureDistBuilt();
  const dist = (p) => import(pathToFileURL(path.join(REPO_ROOT, 'dist', p)).href);
  const [drawer, layout, focus] = await Promise.all([
    dist('app/workspace/drawer.js'),
    dist('ui/drawer-layout.js'),
    dist('ui/panel-focus.js'),
  ]);
  return { ...drawer, DrawerKinds: layout.DrawerKinds, FocusPanes: focus.FocusPanes };
}

const animation = () => [];
const baseModel = (focusPane) => ({
  fileDrawerOpen: true,
  graftDrawerOpen: true,
  fileDrawerProgress: 1,
  graftDrawerProgress: 1,
  fileSearchEditing: false,
  editor: {},
  focusPane,
});

test('closing a different drawer keeps the focused visible pane', async () => {
  const { closeDrawer, DrawerKinds, FocusPanes } = await load();
  const [next] = closeDrawer(baseModel(FocusPanes.Files), DrawerKinds.Graft, animation);
  assert.equal(next.focusPane, FocusPanes.Files);
  assert.equal(next.graftDrawerOpen, false);
});

test('closing the focused drawer falls back to the default visible pane', async () => {
  const { closeDrawer, DrawerKinds, FocusPanes } = await load();
  const [next] = closeDrawer(baseModel(FocusPanes.Graft), DrawerKinds.Graft, animation);
  assert.equal(next.focusPane, FocusPanes.Editor);
});
