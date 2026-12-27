import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist, mockEditor } from './workspace-helpers.mjs';

const editing = await importDist('app', 'workspace', 'editor-editing.js');
const mode = await importDist('app', 'workspace', 'editor', 'mode.js');
const planner = await importDist('app', 'workspace', 'workspace-text-edit-planner.js');

function cursor(lines, cursorCol, initialMode = mode.EditorModes.Insert) {
  return mockEditor(mode, { lines, cursorRow: 0, cursorCol, mode: initialMode });
}

function insert(editor, key) {
  return editing.updateInsertMode(editor, { key }, { viewportWidth: 80, viewportHeight: 24, allowTabIndent: true });
}

function normal(editor, key) {
  return editing.updateNormalMode(editor, { key }, 80, 24);
}

function expectInsertion(editor, column, byte) {
  assert.equal(editor.mode, mode.EditorModes.Insert);
  assert.equal(planner.planWorkspaceTextInsert(editor, '!').startByte.value, byte);
  assert.equal(editor.cursorCol, column);
}

test('Escape after an astral scalar permits insertion on either side', () => {
  const exited = insert(cursor(['a🙂b'], 3), 'escape');
  assert.equal(exited.mode, mode.EditorModes.Normal);
  expectInsertion(normal(exited, 'i'), 1, 1);
  expectInsertion(normal(exited, 'a'), 3, 5);
});

test('insert arrows step over complete scalars and retain line wrapping', () => {
  const after = insert(cursor(['🙂🙃', 'b'], 0), 'right');
  expectInsertion(after, 2, 4);
  expectInsertion(insert(after, 'left'), 0, 0);
  const end = insert(after, 'right');
  expectInsertion(end, 4, 8);
  const next = insert(end, 'right');
  expectInsertion(next, 0, 9);
  expectInsertion(insert(next, 'left'), 4, 8);
});

test('vertical moves snap a split destination column back to the scalar start', () => {
  const editor = cursor(['ab', '🙂x'], 1);
  expectInsertion(insert(editor, 'down'), 0, 3);
  const moved = normal({ ...editor, mode: mode.EditorModes.Normal }, 'down');
  expectInsertion(normal(moved, 'i'), 0, 3);
});

test('normal motion and line end preserve astral scalar boundaries', () => {
  const start = cursor(['🙂b🙃'], 0, mode.EditorModes.Normal);
  const middle = normal(start, 'right');
  assert.equal(middle.cursorCol, 2);
  assert.equal(normal(middle, 'left').cursorCol, 0);
  const last = normal(start, 'end');
  assert.equal(last.cursorCol, 3);
  expectInsertion(normal(normal(last, 'right'), 'a'), 5, 9);
});

test('counted Vim movements count scalars rather than UTF-16 units', () => {
  const start = cursor(['🙂🙃z'], 0, mode.EditorModes.Normal);
  const end = normal(normal(start, '2'), 'l');
  expectInsertion(normal(end, 'i'), 4, 8);
  assert.equal(normal(normal(end, '2'), 'h').cursorCol, 0);
});
