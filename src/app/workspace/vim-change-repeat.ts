import { snapshotLines } from '../editor-lines.js';
import { editorText, insertPositionAtIndex, lineStartTextIndex } from './editor-editing-core.js';
import { enterNormalMode } from './editor-editing-helpers.js';
import { VimModeSwitchNames, type VimModeSwitchName } from './vim-grammar-vocabulary.js';
import { EditorModes } from './editor/mode.js';
import type { EditorState } from './editor/model.js';

function insertionIndex(editor: EditorState): number {
  return lineStartTextIndex(editor.lines, editor.cursorRow) + editor.cursorCol;
}

export function beginChangeRepeat(editor: EditorState, modeSwitch?: VimModeSwitchName) {
  // Opening a row or changing a range is already an edit, even without typing.
  const onlyMoved = modeSwitch != null && modeSwitch !== VimModeSwitchNames.OpenLineAbove
    && modeSwitch !== VimModeSwitchNames.OpenLineBelow;
  return {
    start: insertionIndex(editor),
    lines: editor.lines,
    ...(onlyMoved ? { onEmpty: { previous: editor.lastVimEdit } } : {}),
  };
}

// Keep the immutable Insert entry rows only until Escape. Capture accepted text, including corrections.
export function finishChangeRepeat(editor: EditorState): EditorState {
  const repeat = editor.lastVimEdit;
  const change = repeat?.change;
  if (!change || !('start' in change)) return editor;
  const before = editorText({ ...editor, lines: change.lines });
  const after = editorText(editor);
  const end = change.start + after.length - before.length;
  if (end < change.start || !after.startsWith(before.slice(0, change.start)) || !after.endsWith(before.slice(change.start))) {
    // Edits outside the replacement cannot safely be replayed as a single change.
    return { ...editor, lastVimEdit: undefined };
  }
  if (end === change.start && change.onEmpty) return { ...editor, lastVimEdit: change.onEmpty.previous };
  const replacement = after.slice(change.start, end);
  return { ...editor, lastVimEdit: { ...repeat, change: { replacement } } };
}

export function replayChange(editor: EditorState, replacement: string): EditorState {
  if (editor.mode !== EditorModes.Insert || !editor.lastVimEdit) return editor;
  const start = insertionIndex(editor);
  const text = editorText(editor);
  const lines = snapshotLines(text.slice(0, start) + replacement + text.slice(start));
  const position = insertPositionAtIndex(lines, start + replacement.length);
  return enterNormalMode({
    ...editor,
    lines,
    dirty: true,
    cursorRow: position.row,
    cursorCol: position.col,
    lastVimEdit: { ...editor.lastVimEdit, change: { replacement } },
  });
}
