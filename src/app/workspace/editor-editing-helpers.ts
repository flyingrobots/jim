import { clampUtf16Boundary, editableLineLength, nextUtf16Boundary, previousUtf16Boundary } from './workspace-text-position.js';
import { snapshotLines } from '../editor-lines.js';
import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { clampIndex } from './viewport.js';
import { EditorModes, PendingOperators, type PendingOperator } from './editor/mode.js';
import { EditorKeys, LineBoundaries, WordMotions, type LineBoundary, type WordMotion } from './editor/key.js';
import type { EditorState } from './editor/model.js';
import { RegisterKinds } from './editor/model.js';
import {
  clampNormalCol, currentLine, editorText, yankTextRange, deleteTextRange,
  commitMutation, deleteForward, leadingWhitespace, lineSeparatorAt, lineStartTextIndex,
  nextWordStartIndex, normalPositionAtOrBeforeIndex, normalTextIndex, previousWordStartIndex, wordEndIndex,
} from './editor-editing-core.js';

const NORMAL_MODE = EditorModes.Normal;
const INSERT_MODE = EditorModes.Insert;

export function applyPendingOperator(
  editor: EditorState,
  operator: PendingOperator,
  msg: KeyMsg,
): EditorState | undefined {
  if (msg.ctrl || msg.alt) {
    return undefined;
  }

  if (!msg.shift) {
    return applyUnshiftedPendingOperator(editor, operator, msg)
      ?? applyLineEndPendingOperator(editor, operator, msg);
  }

  return applyLineEndPendingOperator(editor, operator, msg);
}

function applyUnshiftedPendingOperator(
  editor: EditorState,
  operator: PendingOperator,
  msg: KeyMsg,
): EditorState | undefined {
  const lineOperator = applyRepeatedLineOperator(editor, operator, msg);
  if (lineOperator != null) {
    return lineOperator;
  }
  if (msg.key === EditorKeys.W) {
    return applyWordMotionOperator(editor, operator, WordMotions.Start);
  }
  if (msg.key === EditorKeys.E) {
    return applyWordMotionOperator(editor, operator, WordMotions.End);
  }
  if (msg.key === EditorKeys.LineStart) {
    return applyLineBoundaryOperator(editor, operator, LineBoundaries.Start);
  }
  return undefined;
}

function applyRepeatedLineOperator(
  editor: EditorState,
  operator: PendingOperator,
  msg: KeyMsg,
): EditorState | undefined {
  if (operator === PendingOperators.Delete && msg.key === EditorKeys.D) {
    return deleteCurrentLine(editor);
  }
  if (operator === PendingOperators.Change && msg.key === EditorKeys.C) {
    return changeCurrentLine(editor);
  }
  if (operator === PendingOperators.Yank && msg.key === EditorKeys.Y) {
    return yankCurrentLine(editor);
  }
  return undefined;
}

function applyLineEndPendingOperator(
  editor: EditorState,
  operator: PendingOperator,
  msg: KeyMsg,
): EditorState | undefined {
  return msg.key === EditorKeys.LineEnd
    ? applyLineBoundaryOperator(editor, operator, LineBoundaries.End)
    : undefined;
}

export function applyWordMotionOperator(
  editor: EditorState,
  operator: PendingOperator,
  motion: WordMotion,
): EditorState {
  const text = editorText(editor);
  if (text.length === 0) {
    return operator === PendingOperators.Change
      ? { ...editor, mode: INSERT_MODE, pendingNormal: undefined }
      : editor;
  }

  const start = normalTextIndex(editor);
  const end = motion === WordMotions.Start
    ? nextWordStartIndex(text, start, true)
    : Math.min(text.length, wordEndIndex(text, start) + 1);

  const safeEnd = Math.max(start + 1, end);
  return applyCharwiseOperator(editor, operator, start, Math.min(text.length, safeEnd));
}

export function applyLineBoundaryOperator(
  editor: EditorState,
  operator: PendingOperator,
  boundary: LineBoundary,
): EditorState {
  const line = currentLine(editor);
  const lineStart = lineStartTextIndex(editor.lines, editor.cursorRow);
  const cursor = normalTextIndex(editor);
  const from = boundary === LineBoundaries.Start ? lineStart : cursor;
  const to = boundary === LineBoundaries.Start ? cursor + 1 : lineStart + line.length;

  if (from >= to) {
    return operator === PendingOperators.Change
      ? { ...editor, mode: INSERT_MODE, pendingNormal: undefined }
      : editor;
  }

  return applyCharwiseOperator(editor, operator, from, to);
}

export function applyCharwiseOperator(
  editor: EditorState,
  operator: PendingOperator,
  start: number,
  end: number,
): EditorState {
  if (operator === PendingOperators.Yank) {
    return yankTextRange(editor, start, end, RegisterKinds.Char);
  }

  return deleteTextRange(editor, start, end, {
    mode: operator === PendingOperators.Change ? INSERT_MODE : NORMAL_MODE,
    register: RegisterKinds.Char,
  });
}

export function enterNormalMode(editor: EditorState): EditorState {
  const line = currentLine(editor);
  if (line.length === 0) {
    return {
      ...editor,
      mode: NORMAL_MODE,
      cursorCol: 0,
      pendingNormal: undefined,
    };
  }

  const nextCol = previousUtf16Boundary(line, editor.cursorCol);
  return {
    ...editor,
    mode: NORMAL_MODE,
    cursorCol: nextCol,
    pendingNormal: undefined,
  };
}

export function enterInsertAfterCursor(editor: EditorState): EditorState {
  const line = currentLine(editor);
  const nextCol = nextUtf16Boundary(line, editor.cursorCol);
  return {
    ...editor,
    mode: INSERT_MODE,
    cursorCol: nextCol,
    pendingNormal: undefined,
  };
}

export function enterInsertAtLineEnd(editor: EditorState): EditorState {
  return {
    ...editor,
    mode: INSERT_MODE,
    cursorCol: editableLineLength(editor.lines, editor.cursorRow),
    pendingNormal: undefined,
  };
}

export function enterInsertAtFirstNonWhitespace(editor: EditorState): EditorState {
  const line = currentLine(editor);
  const match = line.match(/\S/);
  return {
    ...editor,
    mode: INSERT_MODE,
    cursorCol: match == null ? 0 : (match.index ?? 0),
    pendingNormal: undefined,
  };
}

export function openLineBelow(editor: EditorState): EditorState {
  return openLineAt(editor, editor.cursorRow + 1);
}

export function openLineAbove(editor: EditorState): EditorState {
  return openLineAt(editor, editor.cursorRow);
}

function openLineAt(editor: EditorState, row: number): EditorState {
  const text = editorText(editor);
  const startIndex = lineStartTextIndex(editor.lines, row);
  // Copy the separator at this boundary, borrowing the nearest one at either end.
  const boundary = Math.min(Math.max(1, row), editor.lines.length - 1);
  const separator = lineSeparatorAt(text, lineStartTextIndex(editor.lines, boundary));
  return commitMutation(editor, {
    lines: snapshotLines(text.slice(0, startIndex) + separator + text.slice(startIndex)),
    lastOperatorRange: { startIndex, endIndex: startIndex },
    cursorRow: row,
    cursorCol: 0,
    mode: INSERT_MODE,
    pendingNormal: undefined,
  });
}

export function deleteCharUnderCursor(editor: EditorState): EditorState {
  if (editor.readOnly) {
    return editor;
  }
  return deleteForward(editor);
}

export function deleteToLineEnd(editor: EditorState): EditorState {
  return deleteTextRange(editor, normalTextIndex(editor), lineStartTextIndex(editor.lines, editor.cursorRow) + currentLine(editor).length,
    {
      mode: NORMAL_MODE,
      register: RegisterKinds.Char,
    });
}

export function changeToLineEnd(editor: EditorState): EditorState {
  const result = editor.readOnly ? editor : deleteToLineEnd(editor);
  return {
    ...result,
    pendingNormal: undefined,
    mode: INSERT_MODE,
  };
}

export function yankCurrentLine(editor: EditorState): EditorState {
  const line = currentLine(editor);
  const start = lineStartTextIndex(editor.lines, editor.cursorRow);
  return yankTextRange(editor, start, start + line.length, RegisterKinds.Line);
}

export function deleteCurrentLine(editor: EditorState): EditorState {
  const line = currentLine(editor);
  const start = lineStartTextIndex(editor.lines, editor.cursorRow);
  const includeLineBreak = editor.cursorRow < editor.lines.length - 1 ? 1 : 0;
  return deleteTextRange(editor, start, start + line.length + includeLineBreak, {
    mode: NORMAL_MODE,
    register: RegisterKinds.Line,
  });
}

export function changeCurrentLine(editor: EditorState): EditorState {
  return {
    ...deleteCurrentLine(editor),
    mode: INSERT_MODE,
    pendingNormal: undefined,
  };
}

export function moveCursorLeftInsert(editor: EditorState): EditorState {
  if (editor.cursorCol > 0) {
    return {
      ...editor,
      cursorCol: previousUtf16Boundary(currentLine(editor), editor.cursorCol),
      pendingNormal: undefined,
    };
  }

  if (editor.cursorRow === 0) {
    return editor;
  }

  const prevLine = editor.lines[editor.cursorRow - 1] ?? '';
  return {
    ...editor,
    cursorRow: editor.cursorRow - 1,
    cursorCol: prevLine.length,
    pendingNormal: undefined,
  };
}

export function moveCursorRightInsert(editor: EditorState): EditorState {
  const line = currentLine(editor);
  if (editor.cursorCol < line.length) {
    return {
      ...editor,
      cursorCol: nextUtf16Boundary(line, editor.cursorCol),
      pendingNormal: undefined,
    };
  }

  if (editor.cursorRow >= editor.lines.length - 1) {
    return editor;
  }

  return {
    ...editor,
    cursorRow: editor.cursorRow + 1,
    cursorCol: 0,
    pendingNormal: undefined,
  };
}

export function moveCursorVerticalInsert(editor: EditorState, delta: number): EditorState {
  const nextRow = clampIndex(editor.cursorRow + delta, editor.lines.length);
  const nextLine = editor.lines[nextRow] ?? '';
  return {
    ...editor,
    cursorRow: nextRow,
    cursorCol: clampUtf16Boundary(nextLine, editor.cursorCol),
    pendingNormal: undefined,
  };
}

export function moveCursorLeftNormal(editor: EditorState): EditorState {
  return {
    ...editor,
    cursorCol: previousUtf16Boundary(currentLine(editor), editor.cursorCol),
    pendingNormal: undefined,
  };
}

export function moveCursorRightNormal(editor: EditorState): EditorState {
  const line = currentLine(editor);
  return {
    ...editor,
    cursorCol: clampNormalCol(nextUtf16Boundary(line, editor.cursorCol), line),
    pendingNormal: undefined,
  };
}

export function moveCursorVerticalNormal(editor: EditorState, delta: number): EditorState {
  const nextRow = clampIndex(editor.cursorRow + delta, editor.lines.length);
  const nextLine = editor.lines[nextRow] ?? '';
  return {
    ...editor,
    cursorRow: nextRow,
    cursorCol: clampNormalCol(editor.cursorCol, nextLine),
    pendingNormal: undefined,
  };
}

export function moveCursorToLineStart(editor: EditorState): EditorState {
  return {
    ...editor,
    cursorCol: 0,
    pendingNormal: undefined,
  };
}

export function moveCursorToLineEnd(editor: EditorState): EditorState {
  const line = currentLine(editor);
  return {
    ...editor,
    cursorCol: previousUtf16Boundary(line, line.length),
    pendingNormal: undefined,
  };
}

export function moveCursorToFirstNonWhitespace(editor: EditorState): EditorState {
  return {
    ...editor,
    cursorCol: leadingWhitespace(currentLine(editor)).length,
    pendingNormal: undefined,
  };
}

export function moveCursorToTop(editor: EditorState): EditorState {
  const line = editor.lines[0] ?? '';
  return {
    ...editor,
    cursorRow: 0,
    cursorCol: clampNormalCol(editor.cursorCol, line),
    pendingNormal: undefined,
  };
}

export function moveCursorToBottom(editor: EditorState): EditorState {
  const row = Math.max(0, editor.lines.length - 1);
  const line = editor.lines[row] ?? '';
  return {
    ...editor,
    cursorRow: row,
    cursorCol: clampNormalCol(editor.cursorCol, line),
    pendingNormal: undefined,
  };
}

export function moveCursorToWordEnd(editor: EditorState): EditorState {
  const text = editorText(editor);
  if (text.length === 0) {
    return editor;
  }

  const current = normalTextIndex(editor);
  const next = Math.min(text.length - 1, wordEndIndex(text, current));
  const nextPos = normalPositionAtOrBeforeIndex(editor.lines, next);
  return {
    ...editor,
    cursorRow: nextPos.row,
    cursorCol: nextPos.col,
    pendingNormal: undefined,
  };
}

export function moveCursorToNextWordStart(editor: EditorState): EditorState {
  const text = editorText(editor);
  if (text.length === 0) {
    return editor;
  }

  const target = nextWordStartIndex(text, normalTextIndex(editor));
  const position = normalPositionAtOrBeforeIndex(editor.lines, target);
  return {
    ...editor,
    cursorRow: position.row,
    cursorCol: position.col,
    pendingNormal: undefined,
  };
}

export function moveCursorToPreviousWordStart(editor: EditorState): EditorState {
  const text = editorText(editor);
  if (text.length === 0) {
    return editor;
  }

  const target = previousWordStartIndex(text, normalTextIndex(editor));
  const position = normalPositionAtOrBeforeIndex(editor.lines, target);
  return {
    ...editor,
    cursorRow: position.row,
    cursorCol: position.col,
    pendingNormal: undefined,
  };
}


export * from './editor-editing-core.js';
