import { editableLineLength } from './workspace-text-position.js';
import { snapshotLines } from '../editor-lines.js';
import type { EditorState } from './editor/model.js';
import { EditorModes } from './editor/mode.js';
import {
  clampNormalCol,
  commitMutation,
  editorText,
  leadingWhitespace,
  normalPositionAtOrBeforeIndex,
} from './editor-editing-core.js';
import {
  enterInsertAfterCursor,
  enterInsertAtFirstNonWhitespace,
  enterInsertAtLineEnd,
  openLineAbove,
  openLineBelow,
} from './editor-editing-helpers.js';
import {
  VimMarkActionNames,
  type VimMarkActionName,
  VimModeSwitchNames,
  type VimModeSwitchName,
} from './vim-grammar-vocabulary.js';
import { vimMotionBasisDigest } from './vim-motion-basis-digest.js';
import type { VimTextRange } from './vim-motion-resolver.js';

export type VimCaseTransform = 'lowercase' | 'swapCase' | 'uppercase';
export type VimCaseTransformOperator = 'lowercase' | 'swapCase' | 'uppercase';
export type VimJoinSpacing = 'compact' | 'spaced';
export type VimMarkJumpMode = 'exact' | 'line';

interface VimMarkCommand {
  readonly action: VimMarkActionName;
  readonly mark: string;
}

const EMPTY_TEXT = '';
const FIRST_INDEX = 0;
const LINE_BREAK_LENGTH = 1;
const MIN_JOIN_LINES = 2;
const NORMAL_MODE = EditorModes.Normal;
const INSERT_MODE = EditorModes.Insert;
const SINGLE_SPACE = ' ';
const VIM_CASE_LOWERCASE: VimCaseTransform = 'lowercase';
const VIM_CASE_SWAP: VimCaseTransform = 'swapCase';
const VIM_CASE_UPPERCASE: VimCaseTransform = 'uppercase';
const VIM_JOIN_SPACED: VimJoinSpacing = 'spaced';
const VIM_MARK_JUMP_EXACT: VimMarkJumpMode = 'exact';

export function applyVimCaseTransform(
  editor: EditorState,
  range: VimTextRange,
  transform: VimCaseTransform,
): EditorState {
  const text = editorText(editor);
  const from = boundedRangeStart(text, range);
  const to = boundedRangeEnd(text, range, from);
  if (from === to) {
    return editor;
  }

  const original = text.slice(from, to);
  const replacement = transformText(original, transform);
  if (replacement === original) {
    return editor;
  }
  const nextText = `${text.slice(FIRST_INDEX, from)}${replacement}${text.slice(to)}`;
  const nextLines = snapshotLines(nextText);
  const position = normalPositionAtOrBeforeIndex(nextLines, from);
  return commitMutation(editor, {
    lines: nextLines,
    cursorRow: position.row,
    cursorCol: position.col,
    mode: NORMAL_MODE,
  });
}

export function isVimCaseTransformOperator(operator: string | undefined): operator is VimCaseTransformOperator {
  return operator === VIM_CASE_UPPERCASE || operator === VIM_CASE_LOWERCASE || operator === VIM_CASE_SWAP;
}

export function vimCaseTransformForOperator(operator: VimCaseTransformOperator): VimCaseTransform {
  if (operator === VIM_CASE_UPPERCASE) {
    return VIM_CASE_UPPERCASE;
  }
  return operator === VIM_CASE_LOWERCASE ? VIM_CASE_LOWERCASE : VIM_CASE_SWAP;
}

export function applyVimMarkCommand(
  editor: EditorState,
  mark: VimMarkCommand | undefined,
  basisDigest: string,
): EditorState {
  if (mark == null) {
    return editor;
  }
  if (mark.action === VimMarkActionNames.Set) {
    return setVimMark(editor, mark.mark, basisDigest);
  }
  if (mark.action === VimMarkActionNames.JumpExact) {
    return jumpToVimMark(editor, mark.mark, VIM_MARK_JUMP_EXACT, basisDigest);
  }
  return mark.action === VimMarkActionNames.JumpLine
    ? jumpToVimMark(editor, mark.mark, 'line', basisDigest)
    : editor;
}

export function applyVimModeSwitch(
  editor: EditorState,
  modeSwitch: VimModeSwitchName,
): EditorState {
  if (modeSwitch === VimModeSwitchNames.InsertBefore) {
    return { ...editor, mode: INSERT_MODE, pendingNormal: undefined };
  }
  if (modeSwitch === VimModeSwitchNames.InsertAfter) {
    return enterInsertAfterCursor(editor);
  }
  if (modeSwitch === VimModeSwitchNames.InsertLineEnd) {
    return enterInsertAtLineEnd(editor);
  }
  if (modeSwitch === VimModeSwitchNames.InsertFirstNonWhitespace) {
    return enterInsertAtFirstNonWhitespace(editor);
  }
  if (modeSwitch === VimModeSwitchNames.OpenLineAbove) {
    return openLineAbove(editor);
  }
  return modeSwitch === VimModeSwitchNames.OpenLineBelow ? openLineBelow(editor) : editor;
}

export function applyVimJoinCurrentLine(
  editor: EditorState,
  spacing: VimJoinSpacing,
  count = MIN_JOIN_LINES,
): EditorState {
  const { lines, cursorRow } = editor;
  const end = Math.min(lines.length, cursorRow + Math.max(MIN_JOIN_LINES, count));
  if (end - cursorRow < MIN_JOIN_LINES) {
    return editor;
  }

  const lastRow = end - LINE_BREAK_LENGTH;
  const parts: string[] = [];
  for (let row = cursorRow; row < lastRow; row += 1) {
    const content = (lines[row] ?? EMPTY_TEXT).slice(FIRST_INDEX, editableLineLength(lines, row));
    parts.push(content);
  }
  const current = joinPrefix(parts, spacing);
  const next = lines[lastRow] ?? EMPTY_TEXT;
  const boundary = editableLineLength(lines, lastRow);
  const joined = joinedLineText(current, next.slice(FIRST_INDEX, boundary), spacing);
  return commitMutation(editor, {
    lines: [...lines.slice(FIRST_INDEX, cursorRow), joined + next.slice(boundary), ...lines.slice(end)],
    cursorCol: clampNormalCol(joinCursorColumn(current, spacing), joined),
    mode: NORMAL_MODE,
  });
}

function joinPrefix(parts: readonly string[], spacing: VimJoinSpacing): string {
  if (spacing !== VIM_JOIN_SPACED) return parts.join(EMPTY_TEXT);
  return parts.map((part, index) => index === FIRST_INDEX ? part.trimEnd() : part.trim())
    .filter(part => part.length > EMPTY_TEXT.length)
    .join(SINGLE_SPACE);
}

export function setVimMark(
  editor: EditorState,
  mark: string,
  basisDigest: string,
): EditorState {
  return {
    ...editor,
    marks: {
      ...(editor.marks ?? {}),
      [mark]: {
        basisDigest,
        column: editor.cursorCol,
        row: editor.cursorRow,
      },
    },
    pendingNormal: undefined,
    pendingVimKeys: undefined,
  };
}

export function jumpToVimMark(
  editor: EditorState,
  mark: string,
  mode: VimMarkJumpMode,
  basisDigest = vimMotionBasisDigest(editor.lines),
): EditorState {
  const target = editor.marks?.[mark];
  if (target == null || target.basisDigest !== basisDigest) {
    return editor;
  }

  const row = boundedRow(editor, target.row);
  const line = editor.lines[row] ?? EMPTY_TEXT;
  const column = mode === VIM_MARK_JUMP_EXACT
    ? clampNormalCol(target.column, line)
    : leadingWhitespace(line).length;
  return {
    ...editor,
    cursorRow: row,
    cursorCol: clampNormalCol(column, line),
    pendingNormal: undefined,
    pendingVimKeys: undefined,
  };
}

function transformText(text: string, transform: VimCaseTransform): string {
  if (transform === VIM_CASE_UPPERCASE) {
    return text.toUpperCase();
  }
  if (transform === VIM_CASE_LOWERCASE) {
    return text.toLowerCase();
  }
  return Array.from(text, swapCaseChar).join(EMPTY_TEXT);
}

function joinedLineText(current: string, next: string, spacing: VimJoinSpacing): string {
  return spacing === VIM_JOIN_SPACED
    ? spacedJoinedLineText(current, next)
    : `${current}${next}`;
}

function spacedJoinedLineText(current: string, next: string): string {
  const currentTrimmed = current.trimEnd();
  const nextTrimmed = next.trimStart();
  return `${currentTrimmed}${joinSeparator(currentTrimmed, nextTrimmed)}${nextTrimmed}`;
}

function joinSeparator(current: string, next: string): string {
  return current.length > EMPTY_TEXT.length && next.length > EMPTY_TEXT.length
    ? SINGLE_SPACE
    : EMPTY_TEXT;
}

function joinCursorColumn(current: string, spacing: VimJoinSpacing): number {
  return spacing === VIM_JOIN_SPACED ? current.trimEnd().length : current.length;
}

function swapCaseChar(char: string): string {
  const upper = char.toUpperCase();
  const lower = char.toLowerCase();
  return char === upper ? lower : upper;
}

function boundedRangeStart(text: string, range: VimTextRange): number {
  return Math.max(FIRST_INDEX, Math.min(range.start, range.end, text.length));
}

function boundedRangeEnd(text: string, range: VimTextRange, from: number): number {
  return Math.max(from, Math.min(text.length, Math.max(range.start, range.end)));
}

function boundedRow(editor: EditorState, row: number): number {
  return Math.max(FIRST_INDEX, Math.min(row, Math.max(FIRST_INDEX, editor.lines.length - LINE_BREAK_LENGTH)));
}
