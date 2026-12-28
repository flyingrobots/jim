import { finishChangeRepeat } from './vim-change-repeat.js';
import { clampUtf16Boundary, editableLineLength, previousUtf16Boundary } from './workspace-text-position.js';
import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { clampIndex } from './viewport.js';
import { EditorModes, PendingNormals, PendingOperators as PENDING_OPERATOR, type PendingNormal, type PendingOperator } from './editor/mode.js';
import { EditorKeys as EDITOR_KEY, PastePlacements as PASTE_PLACEMENT } from './editor/key.js';
import type { EditorState } from './editor/model.js';
import * as editingHelpers from './editor-editing-helpers.js';
import { parseVimChordSyntax, VimChordSyntaxFamilies, VimChordSyntaxKinds, type VimChordSyntax } from './vim-chord-syntax.js';
import { applyVimChordSyntaxToEditor, repeatLastVimEdit } from './vim-command-executor.js';
import { VimOperatorNames, VimRepeatKey } from './vim-grammar-vocabulary.js';

const {
  applyPendingOperator,
  enterNormalMode,
  enterInsertAfterCursor,
  enterInsertAtLineEnd,
  enterInsertAtFirstNonWhitespace,
  openLineBelow,
  openLineAbove,
  deleteCharUnderCursor,
  deleteToLineEnd,
  changeToLineEnd,
  yankCurrentLine,
  moveCursorLeftInsert,
  moveCursorRightInsert,
  moveCursorVerticalInsert,
  moveCursorLeftNormal,
  moveCursorRightNormal,
  moveCursorVerticalNormal,
  moveCursorToLineStart,
  moveCursorToLineEnd,
  moveCursorToFirstNonWhitespace,
  moveCursorToTop,
  moveCursorToBottom,
  moveCursorToWordEnd,
  moveCursorToNextWordStart,
  moveCursorToPreviousWordStart,
  pasteRegister,
  backspace,
  insertText,
  deleteForward,
  insertNewline,
  currentLine,
  keyToText,
  clampNormalCol,
} = editingHelpers;

const INSERT_MODE = EditorModes.Insert;
const INSERT_TAB_TEXT = '  ';
const KEY_DESCRIPTOR_SEPARATOR = '|';
const MODIFIER_ACTIVE = '1';
const MODIFIER_INACTIVE = '0';
const PREVIEW_MIN_SCROLL_ROW = 0;
const PREVIEW_SCROLL_STEP = 1;
const VIM_PENDING_KIND = VimChordSyntaxKinds['Pending'];
const VIM_COMPLETE_KIND = VimChordSyntaxKinds['Complete'];

interface EditorViewport {
  readonly width: number;
  readonly height: number;
}

export interface UpdateInsertModeOptions {
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly allowTabIndent: boolean;
}

interface KeyDescriptor {
  readonly key: string;
  readonly ctrl?: boolean;
  readonly alt?: boolean;
  readonly shift?: boolean;
}

interface NormalCommandDefinition extends KeyDescriptor {
  readonly run: (editor: EditorState, viewport: EditorViewport) => EditorState;
}

const PENDING_OPERATOR_BY_TOKEN = new Map<PendingNormal, PendingOperator>([
  [PendingNormals.Change, PENDING_OPERATOR.Change],
  [PendingNormals.Delete, PENDING_OPERATOR.Delete],
  [PendingNormals.Yank, PENDING_OPERATOR.Yank],
]);

const NORMAL_COMMANDS: readonly NormalCommandDefinition[] = [
  { key: EDITOR_KEY.I, run: (editor) => ({ ...editor, mode: INSERT_MODE }) },
  { key: EDITOR_KEY.A, run: (editor) => enterInsertAfterCursor(editor) },
  { key: EDITOR_KEY.A, shift: true, run: (editor) => enterInsertAtLineEnd(editor) },
  { key: EDITOR_KEY.I, shift: true, run: (editor) => enterInsertAtFirstNonWhitespace(editor) },
  { key: EDITOR_KEY.O, run: (editor) => openLineBelow(editor) },
  { key: EDITOR_KEY.O, shift: true, run: (editor) => openLineAbove(editor) },
  { key: EDITOR_KEY.P, run: (editor) => pasteRegister(editor, PASTE_PLACEMENT.After) },
  { key: EDITOR_KEY.P, shift: true, run: (editor) => pasteRegister(editor, PASTE_PLACEMENT.Before) },
  { key: EDITOR_KEY.X, run: (editor) => deleteCharUnderCursor(editor) },
  { key: EDITOR_KEY.D, run: (editor) => ({ ...editor, pendingNormal: PendingNormals.Delete }) },
  { key: EDITOR_KEY.C, run: (editor) => ({ ...editor, pendingNormal: PendingNormals.Change }) },
  { key: EDITOR_KEY.Y, run: (editor) => ({ ...editor, pendingNormal: PendingNormals.Yank }) },
  { key: EDITOR_KEY.G, run: (editor) => ({ ...editor, pendingNormal: PendingNormals.GoTo }) },
  { key: EDITOR_KEY.D, shift: true, run: (editor) => deleteToLineEnd(editor) },
  { key: EDITOR_KEY.C, shift: true, run: (editor) => changeToLineEnd(editor) },
  { key: EDITOR_KEY.Y, shift: true, run: (editor) => yankCurrentLine(editor) },
];

const NORMAL_MOTIONS: readonly NormalCommandDefinition[] = [
  { key: EDITOR_KEY.W, run: (editor) => moveCursorToNextWordStart(editor) },
  { key: EDITOR_KEY.B, run: (editor) => moveCursorToPreviousWordStart(editor) },
  { key: EDITOR_KEY.E, run: (editor) => moveCursorToWordEnd(editor) },
  { key: EDITOR_KEY.FirstNonWhitespace, run: (editor) => moveCursorToFirstNonWhitespace(editor) },
  { key: EDITOR_KEY.G, shift: true, run: (editor) => moveCursorToBottom(editor) },
  { key: EDITOR_KEY.LineStart, run: (editor) => moveCursorToLineStart(editor) },
  { key: EDITOR_KEY.LineEnd, run: (editor) => moveCursorToLineEnd(editor) },
  { key: EDITOR_KEY.H, run: (editor) => moveCursorLeftNormal(editor) },
  { key: EDITOR_KEY.Left, run: (editor) => moveCursorLeftNormal(editor) },
  { key: EDITOR_KEY.L, run: (editor) => moveCursorRightNormal(editor) },
  { key: EDITOR_KEY.Right, run: (editor) => moveCursorRightNormal(editor) },
  { key: EDITOR_KEY.J, run: (editor) => moveCursorVerticalNormal(editor, 1) },
  { key: EDITOR_KEY.Down, run: (editor) => moveCursorVerticalNormal(editor, 1) },
  { key: EDITOR_KEY.K, run: (editor) => moveCursorVerticalNormal(editor, -1) },
  { key: EDITOR_KEY.Up, run: (editor) => moveCursorVerticalNormal(editor, -1) },
  { key: EDITOR_KEY.PageUp, run: (editor, viewport) => moveCursorVerticalNormal(editor, -viewport.height) },
  { key: EDITOR_KEY.PageDown, run: (editor, viewport) => moveCursorVerticalNormal(editor, viewport.height) },
  { key: EDITOR_KEY.Home, run: (editor) => moveCursorToLineStart(editor) },
  { key: EDITOR_KEY.End, run: (editor) => moveCursorToLineEnd(editor) },
];

const NORMAL_MOTION_MAP = new Map<string, NormalCommandDefinition['run']>(
  NORMAL_MOTIONS.map((command) => [keyDescriptorId(command), command.run]),
);

const NORMAL_COMMAND_MAP = new Map<string, NormalCommandDefinition['run']>(
  [...NORMAL_COMMANDS, ...NORMAL_MOTIONS].map((command) => [keyDescriptorId(command), command.run]),
);

function leftmostVisibleOffset(line: string, end: number, width: number): number {
  let start = end;
  for (let cells = 1; cells < width && start > 0; cells += 1) {
    start = previousUtf16Boundary(line, start);
  }
  return start;
}

export function ensureEditorVisible(editor: EditorState, width: number, height: number): EditorState {
  const normalized = normalizeEditor(editor);
  const line = currentLine(normalized);
  const safeWidth = Math.max(1, width);
  const safeHeight = Math.max(1, height);

  let scrollRow = normalized.scrollRow;
  let scrollCol = clampUtf16Boundary(line, normalized.scrollCol);

  if (normalized.cursorRow < scrollRow) {
    scrollRow = normalized.cursorRow;
  } else if (normalized.cursorRow >= scrollRow + safeHeight) {
    scrollRow = normalized.cursorRow - safeHeight + 1;
  }

  if (normalized.cursorCol < scrollCol) {
    scrollCol = normalized.cursorCol;
  } else if (normalized.cursorCol >= scrollCol + safeWidth) {
    scrollCol = Math.max(scrollCol, leftmostVisibleOffset(line, normalized.cursorCol, safeWidth));
  }

  const maxScrollCol = leftmostVisibleOffset(line, editableLineLength(normalized.lines, normalized.cursorRow), safeWidth);

  return {
    ...normalized,
    scrollRow: Math.max(0, scrollRow),
    scrollCol: Math.max(0, Math.min(scrollCol, maxScrollCol)),
  };
}

export function normalizeEditor(editor: EditorState): EditorState {
  const row = clampIndex(editor.cursorRow, editor.lines.length);
  const line = (editor.lines[row] ?? '').slice(0, editableLineLength(editor.lines, row));
  const cursorCol = editor.mode === INSERT_MODE
    ? clampUtf16Boundary(line, editor.cursorCol)
    : clampNormalCol(editor.cursorCol, line);

  return {
    ...editor,
    cursorRow: row,
    cursorCol,
  };
}

export function updateInsertMode(
  editor: EditorState,
  msg: KeyMsg,
  options: UpdateInsertModeOptions,
): EditorState {
  const viewport: EditorViewport = {
    width: Math.max(1, options.viewportWidth),
    height: Math.max(1, options.viewportHeight),
  };

  if (msg.key === EDITOR_KEY.Escape) {
    return ensureEditorVisible(enterNormalMode(finishChangeRepeat(editor)), viewport.width, viewport.height);
  }
  if (editor.readOnly) {
    return editor;
  }

  const edited = updateInsertNavigation(editor, msg, viewport)
    ?? updateInsertMutation(editor, msg, options)
    ?? updateInsertText(editor, msg);
  if (edited != null) {
    return ensureEditorVisible(edited, viewport.width, viewport.height);
  }

  return ensureEditorVisible(editor, viewport.width, viewport.height);
}

function updateInsertNavigation(
  editor: EditorState,
  msg: KeyMsg,
  viewport: EditorViewport,
): EditorState | undefined {
  if (msg.key === EDITOR_KEY.Left) {
    return moveCursorLeftInsert(editor);
  }
  if (msg.key === EDITOR_KEY.Right) {
    return moveCursorRightInsert(editor);
  }
  return updateInsertVerticalNavigation(editor, msg, viewport);
}

function updateInsertVerticalNavigation(
  editor: EditorState,
  msg: KeyMsg,
  viewport: EditorViewport,
): EditorState | undefined {
  if (msg.key === EDITOR_KEY.Up) {
    return moveCursorVerticalInsert(editor, -1);
  }
  if (msg.key === EDITOR_KEY.Down) {
    return moveCursorVerticalInsert(editor, 1);
  }
  if (msg.key === EDITOR_KEY.PageUp) {
    return moveCursorVerticalInsert(editor, -viewport.height);
  }
  if (msg.key === EDITOR_KEY.PageDown) {
    return moveCursorVerticalInsert(editor, viewport.height);
  }
  return updateInsertLineNavigation(editor, msg);
}

function updateInsertLineNavigation(editor: EditorState, msg: KeyMsg): EditorState | undefined {
  if (msg.key === EDITOR_KEY.Home) {
    return { ...editor, cursorCol: 0 };
  }
  if (msg.key === EDITOR_KEY.End) {
    return { ...editor, cursorCol: currentLine(editor).length };
  }
  return undefined;
}

function updateInsertMutation(
  editor: EditorState,
  msg: KeyMsg,
  options: Pick<UpdateInsertModeOptions, 'allowTabIndent'>,
): EditorState | undefined {
  if (msg.key === EDITOR_KEY.Backspace) {
    return backspace(editor);
  }
  if (msg.key === EDITOR_KEY.Delete) {
    return deleteForward(editor);
  }
  if (msg.key === EDITOR_KEY.Enter) {
    return insertNewline(editor);
  }
  if (options.allowTabIndent && msg.key === EDITOR_KEY.Tab) {
    return insertText(editor, INSERT_TAB_TEXT);
  }
  return undefined;
}

function updateInsertText(editor: EditorState, msg: KeyMsg): EditorState | undefined {
  const inserted = keyToText(msg);
  return inserted == null ? undefined : insertText(editor, inserted);
}

export function updateNormalMode(
  editor: EditorState,
  msg: KeyMsg,
  viewportWidth: number,
  viewportHeight: number,
): EditorState {
  const viewport = {
    width: Math.max(1, viewportWidth),
    height: Math.max(1, viewportHeight),
  };

  if (msg.key === EDITOR_KEY.Escape) {
    return ensureEditorVisible(clearNormalPending(editor), viewport.width, viewport.height);
  }

  const vimResult = updateVimNormalCommand(editor, msg, viewport);
  if (vimResult != null) {
    return vimResult;
  }

  if (editor.readOnly) {
    const motion = NORMAL_MOTION_MAP.get(keyDescriptorId(msg));
    return ensureEditorVisible(motion?.(editor, viewport) ?? editor, viewport.width, viewport.height);
  }

  const pendingResult = applyPendingNormal(editor, msg, viewport);
  if (pendingResult != null) {
    return pendingResult;
  }

  const command = NORMAL_COMMAND_MAP.get(keyDescriptorId(msg));
  if (command != null) {
    return ensureEditorVisible(command(editor, viewport), viewport.width, viewport.height);
  }

  return ensureEditorVisible(editor, viewport.width, viewport.height);
}

function updateVimNormalCommand(
  editor: EditorState,
  msg: KeyMsg,
  viewport: EditorViewport,
): EditorState | undefined {
  if (editor.pendingVimKeys == null && editor.pendingNormal != null) {
    return undefined;
  }
  const key = keyToText(msg);
  if (key == null) {
    return editor.pendingVimKeys == null
      ? undefined
      : ensureEditorVisible(clearNormalPending(editor), viewport.width, viewport.height);
  }
  if (key === VimRepeatKey && editor.pendingVimKeys == null) {
    const repeated = editor.readOnly ? clearNormalPending(editor) : repeatLastVimEdit(editor);
    return ensureEditorVisible(repeated, viewport.width, viewport.height);
  }
  return applyVimSyntaxResult(editor, parseVimChordSyntax(nextVimKeys(editor, key)), viewport);
}

function allowedReadOnlyChord(syntax: VimChordSyntax): boolean {
  return syntax.family === VimChordSyntaxFamilies.Motion || syntax.family === VimChordSyntaxFamilies.Mark
    || syntax.operator === VimOperatorNames.Yank || syntax.operator === VimOperatorNames.YankLine;
}

function applyVimSyntaxResult(
  editor: EditorState,
  syntax: VimChordSyntax,
  viewport: EditorViewport,
): EditorState | undefined {
  if (syntax.kind === VIM_PENDING_KIND) {
    return ensureEditorVisible(pendingVimEditor(editor, syntax), viewport.width, viewport.height);
  }
  if (syntax.kind === VIM_COMPLETE_KIND) {
    const next = editor.readOnly && !allowedReadOnlyChord(syntax)
      ? clearNormalPending(editor)
      : applyVimChordSyntaxToEditor(editor, syntax);
    return ensureEditorVisible(next, viewport.width, viewport.height);
  }
  return editor.pendingVimKeys == null
    ? undefined
    : ensureEditorVisible(clearNormalPending(editor), viewport.width, viewport.height);
}

function pendingVimEditor(editor: EditorState, syntax: VimChordSyntax): EditorState {
  return {
    ...editor,
    pendingVimKeys: syntax.keys,
    pendingNormal: pendingNormalFromVimSyntax(syntax),
  };
}

function pendingNormalFromVimSyntax(syntax: VimChordSyntax): PendingNormal | undefined {
  if (syntax.operator === VimOperatorNames.Delete) {
    return PendingNormals.Delete;
  }
  if (syntax.operator === VimOperatorNames.Change) {
    return PendingNormals.Change;
  }
  if (syntax.operator === VimOperatorNames.Yank) {
    return PendingNormals.Yank;
  }
  return syntax.keys.at(-1) === EDITOR_KEY.G ? PendingNormals.GoTo : undefined;
}

function nextVimKeys(editor: EditorState, key: string): readonly string[] {
  return [...(editor.pendingVimKeys ?? []), key];
}

function clearNormalPending(editor: EditorState): EditorState {
  return {
    ...editor,
    pendingNormal: undefined,
    pendingVimKeys: undefined,
  };
}

function applyPendingNormal(
  editor: EditorState,
  msg: KeyMsg,
  viewport: EditorViewport,
): EditorState | undefined {
  const pending = editor.pendingNormal;
  if (pending == null) {
    return undefined;
  }

  const cleared = { ...editor, pendingNormal: undefined };
  if (pending === PendingNormals.GoTo) {
    if (keyDescriptorId(msg) === keyDescriptorId({ key: EDITOR_KEY.G })) {
      return ensureEditorVisible(moveCursorToTop(cleared), viewport.width, viewport.height);
    }
    return updateNormalMode(cleared, msg, viewport.width, viewport.height);
  }

  const operator = PENDING_OPERATOR_BY_TOKEN.get(pending);
  const operated = operator == null ? undefined : applyPendingOperator(cleared, operator, msg);
  if (operated != null) {
    return ensureEditorVisible(operated, viewport.width, viewport.height);
  }
  return updateNormalMode(cleared, msg, viewport.width, viewport.height);
}

function keyDescriptorId(descriptor: KeyDescriptor): string {
  return [
    modifierId(descriptor.ctrl),
    modifierId(descriptor.alt),
    modifierId(descriptor.shift),
    descriptor.key,
  ].join(KEY_DESCRIPTOR_SEPARATOR);
}

function modifierId(value: boolean | undefined): string {
  return value === true ? MODIFIER_ACTIVE : MODIFIER_INACTIVE;
}

export function scrollPreview(editor: EditorState, msg: KeyMsg, height: number): EditorState {
  const maxScrollRow = Math.max(PREVIEW_MIN_SCROLL_ROW, editor.lines.length - PREVIEW_SCROLL_STEP);
  if (msg.key === EDITOR_KEY.Up || msg.key === EDITOR_KEY.K) {
    return { ...editor, scrollRow: Math.max(PREVIEW_MIN_SCROLL_ROW, editor.scrollRow - PREVIEW_SCROLL_STEP) };
  }
  if (msg.key === EDITOR_KEY.Down || msg.key === EDITOR_KEY.J) {
    return { ...editor, scrollRow: Math.min(maxScrollRow, editor.scrollRow + PREVIEW_SCROLL_STEP) };
  }
  if (msg.key === EDITOR_KEY.PageUp) {
    return { ...editor, scrollRow: Math.max(PREVIEW_MIN_SCROLL_ROW, editor.scrollRow - height) };
  }
  if (msg.key === EDITOR_KEY.PageDown) {
    return { ...editor, scrollRow: Math.min(maxScrollRow, editor.scrollRow + height) };
  }
  return editor;
}
