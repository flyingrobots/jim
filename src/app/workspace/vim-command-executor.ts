import { isForwardWordMotion } from './vim-word-motion.js';
import { beginChangeRepeat, replayChange } from './vim-change-repeat.js';
import { editableLineLength, enclosingScalarRange, nextUtf16Boundary } from './workspace-text-position.js';
import { RegisterKinds, type EditorState, type RegisterKind, type RegisterState, type VimRepeatTargetState } from './editor/model.js';
import { EditorModes } from './editor/mode.js';
import { PastePlacements } from './editor/key.js';
import {
  deleteTextRange,
  editorText,
  lineSeparatorAt,
  lineStartTextIndex,
  normalPositionAtOrBeforeIndex,
  pasteRegister,
  registerPayload,
  yankTextRange,
} from './editor-editing-core.js';
import {
  parseVimChordSyntax,
  VimChordSyntaxFamilies,
  VimChordSyntaxKinds,
  type VimChordSyntax,
  type VimTextObjectSyntax,
} from './vim-chord-syntax.js';
import { VimOperatorNames, type VimMotionName } from './vim-grammar-vocabulary.js';
import {
  applyVimCaseTransform,
  applyVimJoinCurrentLine,
  applyVimMarkCommand,
  applyVimModeSwitch,
  isVimCaseTransformOperator,
  vimCaseTransformForOperator,
} from './vim-editor-operators.js';
import {
  currentLineRange, forwardWordOperatorTarget,
  lastCountedRow,
  resolveVimCursor,
  resolveVimMotion,
  type VimResolvedMotion,
  type VimResolvedTargetShape,
  VimResolvedTargetShapes,
  type VimTextRange,
  vimMotionBasisDigest,
} from './vim-motion-resolver.js';
import { resolveVimTextObject, type VimResolvedTextObject } from './vim-text-object-resolver.js';

export interface VimExecutionOptions {
  readonly recordRepeat?: boolean;
}

interface VimOperatorTarget {
  readonly destination?: VimResolvedMotion['cursorAfter'];
  readonly basisDigest: string;
  readonly range: VimTextRange;
  readonly shape: VimResolvedTargetShape;
}

interface VimRepeatFacts {
  readonly sourceBasisDigest?: string;
  readonly target?: VimRepeatTargetState;
}

const NORMAL_MODE = EditorModes.Normal;
const INSERT_MODE = EditorModes.Insert;
const RECORD_REPEAT_DEFAULT = true;
const REGISTER_UNNAMED = '"';
const REGISTER_BLACK_HOLE = '_';
const REGISTER_TEXT_EMPTY = '';
const LINE_FEED = '\n';
export function applyVimChordSyntaxToEditor(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions = {},
): EditorState {
  const cleanEditor = clearVimPending(editor);
  if (syntax.kind !== VimChordSyntaxKinds.Complete) {
    return cleanEditor;
  }
  if (syntax.family === VimChordSyntaxFamilies.Motion && syntax.motion != null) {
    return applyResolvedMotion(cleanEditor, syntax.motion, syntax.count);
  }
  if (syntax.family === VimChordSyntaxFamilies.ModeSwitch && syntax.modeSwitch != null) {
    const switched = applyVimModeSwitch(cleanEditor, syntax.modeSwitch);
    return withRepeat(switched, syntax, options, repeatFactsForBasis(cleanEditor));
  }
  if (syntax.family === VimChordSyntaxFamilies.Mark && syntax.mark != null) {
    return applyVimMarkCommand(cleanEditor, syntax.mark, basisDigest(cleanEditor));
  }
  return applyCompleteCommand(cleanEditor, syntax, options);
}

export function repeatLastVimEdit(editor: EditorState): EditorState {
  const repeat = editor.lastVimEdit;
  if (repeat == null) {
    return clearVimPending(editor);
  }
  if (repeat.change && !('replacement' in repeat.change)) return clearVimPending(editor);
  const resolved = applyVimChordSyntaxToEditor(editor, parseVimChordSyntax(repeat.keys));
  return repeat.change ? replayChange(resolved, repeat.change.replacement) : resolved;
}

function applyCompleteCommand(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
): EditorState {
  if (syntax.family === VimChordSyntaxFamilies.OperatorMotion) {
    return applyOperatorMotion(editor, syntax, options);
  }
  if (syntax.family === VimChordSyntaxFamilies.OperatorTextObject) {
    return applyOperatorTextObject(editor, syntax, options);
  }
  if (syntax.family === VimChordSyntaxFamilies.Put && syntax.operator != null) {
    return applyPutOperator(editor, syntax, options);
  }
  return syntax.operator == null ? editor : applyStandaloneOperator(editor, syntax, options);
}

function applyResolvedMotion(
  editor: EditorState,
  motion: VimMotionName,
  count: number | undefined,
): EditorState {
  const cursor = resolveVimCursor({ editor, motion, count });
  return cursor == null ? editor : { ...editor, cursorRow: cursor.row, cursorCol: cursor.column };
}

function applyOperatorMotion(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
): EditorState {
  if (syntax.motion == null || syntax.operator == null) {
    return editor;
  }
  const resolved = resolveVimMotion({
    editor,
    motion: syntax.motion,
    count: syntax.count,
  });
  return 'obstruction' in resolved
    ? editor
    : applyOperatorTarget(editor, syntax, targetFromMotion(editor, syntax, resolved), options);
}

function applyOperatorTextObject(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
): EditorState {
  if (syntax.operator == null || syntax.textObject == null) {
    return editor;
  }
  const resolved = resolveTextObjectTarget(editor, syntax.textObject, syntax.count);
  return resolved == null
    ? editor
    : applyOperatorTarget(editor, syntax, targetFromTextObject(resolved), options);
}

function resolveTextObjectTarget(
  editor: EditorState,
  textObject: VimTextObjectSyntax,
  count: number | undefined,
): VimResolvedTextObject | undefined {
  const resolved = resolveVimTextObject({
    editor,
    count,
    scope: textObject.scope,
    target: textObject.target,
  });
  return 'obstruction' in resolved ? undefined : resolved;
}

function applyStandaloneOperator(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
): EditorState {
  if (syntax.operator === VimOperatorNames.DeleteToLineEnd) {
    return applyDeleteRange(editor, syntax, lineEndTarget(editor, syntax.count), options);
  }
  if (syntax.operator === VimOperatorNames.ChangeToLineEnd) {
    const target = lineEndTarget(editor, syntax.count);
    return withRepeat(
      applyChangeRange(editor, syntax, target),
      syntax,
      options,
      repeatFactsForTarget(target),
    );
  }
  if (syntax.operator === VimOperatorNames.YankLine) {
    return applyYankRange(editor, syntax, currentLineTarget(editor, syntax.count));
  }
  if (syntax.operator === VimOperatorNames.JoinWithSpace || syntax.operator === VimOperatorNames.JoinNoSpace) {
    return withRepeat(
      applyVimJoinCurrentLine(editor, syntax.operator === VimOperatorNames.JoinWithSpace ? 'spaced' : 'compact', syntax.count),
      syntax,
      options,
      repeatFactsForBasis(editor),
    );
  }
  if (syntax.operator === VimOperatorNames.DeleteChar) {
    return applyDeleteChar(editor, syntax, options);
  }
  return editor;
}

function applyDeleteChar(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
): EditorState {
  const line = editor.lines[editor.cursorRow] ?? REGISTER_TEXT_EMPTY;
  const limit = editableLineLength(editor.lines, editor.cursorRow);
  let column = editor.cursorCol;
  for (let left = Math.max(1, syntax.count ?? 1); left > 0 && column < limit; left -= 1) {
    column = nextUtf16Boundary(line, column);
  }
  if (column === editor.cursorCol) return editor;
  const rowStart = lineStartTextIndex(editor.lines, editor.cursorRow);
  const target = {
    basisDigest: basisDigest(editor),
    range: { start: rowStart + editor.cursorCol, end: rowStart + column },
    shape: VimResolvedTargetShapes.Charwise,
  };
  return applyDeleteRange(editor, syntax, target, options);
}

function applyOperatorTarget(
  editor: EditorState,
  syntax: VimChordSyntax,
  target: VimOperatorTarget,
  options: VimExecutionOptions,
): EditorState {
  if (syntax.operator === VimOperatorNames.Delete) {
    return applyDeleteRange(editor, syntax, target, options);
  }
  if (syntax.operator === VimOperatorNames.Change) {
    return withRepeat(applyChangeRange(editor, syntax, target), syntax, options, repeatFactsForTarget(target));
  }
  if (syntax.operator === VimOperatorNames.Yank) {
    return applyYankRange(editor, syntax, target);
  }
  if (isVimCaseTransformOperator(syntax.operator)) {
    return withRepeat(
      applyVimCaseTransform(editor, target.range, vimCaseTransformForOperator(syntax.operator)),
      syntax,
      options,
      repeatFactsForTarget(target),
    );
  }
  return editor;
}

function applyDeleteRange(
  editor: EditorState,
  syntax: VimChordSyntax,
  target: VimOperatorTarget,
  options: VimExecutionOptions,
): EditorState {
  const mutationRange = deletionRangeForTarget(editor, target);
  if (mutationRange.start === mutationRange.end) return editor;
  const register = registerFromRange(editor, target, VimOperatorNames.Delete);
  const next = deleteTextRange(editor, mutationRange.start, mutationRange.end, {
    mode: NORMAL_MODE,
    register: register.kind,
  });
  const deleted = withRegisters(editor, next, syntax.register, register);
  return withRepeat(deleted, syntax, options, repeatFactsForTarget(target));
}

function applyChangeRange(
  editor: EditorState,
  syntax: VimChordSyntax,
  target: VimOperatorTarget,
): EditorState {
  const register = registerFromRange(editor, target, VimOperatorNames.Change);
  // A linewise register omits the final separator. Leave it in place for the replacement row.
  const { start, end } = target.range;
  const changeEnd = register.kind === RegisterKinds.Line ? start + register.text.length : end;
  const next = deleteTextRange(editor, start, changeEnd, {
    mode: INSERT_MODE,
    register: register.kind,
  });
  return withRegisters(editor, next, syntax.register, register);
}

function applyYankRange(
  editor: EditorState,
  syntax: VimChordSyntax,
  target: VimOperatorTarget,
): EditorState {
  const { start, end } = target.range;
  if (start === end && target.shape === VimResolvedTargetShapes.Charwise) return editor;
  const range = start === end ? target.range : enclosingScalarRange(editorText(editor), start, end);
  const register = registerFromRange(editor, { ...target, range }, VimOperatorNames.Yank);
  const next = yankTextRange(editor, range.start, range.end, register.kind);
  const cursor = target.destination;
  const position = register.kind === RegisterKinds.Char
    ? normalPositionAtOrBeforeIndex(editor.lines, range.start)
    : cursor && cursor.row < editor.cursorRow ? { row: cursor.row, col: cursor.column } : undefined;
  const placed = position ? { ...next, cursorRow: position.row, cursorCol: position.col } : next;
  return withRegisters(editor, placed, syntax.register, register);
}

function applyPutOperator(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
): EditorState {
  const register = selectedRegister(editor, syntax.register);
  if (register == null) {
    return editor;
  }
  const placement = syntax.operator === VimOperatorNames.PutBefore
    ? PastePlacements.Before
    : PastePlacements.After;
  const next = pasteRegister(editor, placement, syntax.count, register);
  return withRepeat(next, syntax, options, repeatFactsForBasis(editor));
}

function targetFromMotion(editor: EditorState, syntax: VimChordSyntax, resolved: VimResolvedMotion): VimOperatorTarget {
  const operator = syntax.operator;
  if ((operator === VimOperatorNames.Delete || operator === VimOperatorNames.Yank) && isForwardWordMotion(resolved.motion)) {
    return forwardWordOperatorTarget(editor, resolved, operator);
  }
  const range = syntax.operator === VimOperatorNames.Change && isForwardWordMotion(resolved.motion)
    ? changeWordRange(editorText(editor), resolved.target)
    : resolved.target;
  return {
    basisDigest: resolved.basisDigest,
    range,
    destination: resolved.cursorAfter,
    shape: resolved.targetShape,
  };
}

// Keep the counted word span, but leave its trailing separator unless the motion began in whitespace.
function changeWordRange(text: string, range: VimTextRange): VimTextRange {
  const selected = text.slice(range.start, range.end);
  if (/^\s/.test(selected)) return range;
  return { start: range.start, end: range.start + selected.trimEnd().length };
}

function targetFromTextObject(resolved: VimResolvedTextObject): VimOperatorTarget {
  return {
    basisDigest: resolved.basisDigest,
    range: resolved.targetRange,
    shape: resolved.targetShape,
  };
}

function currentLineTarget(editor: EditorState, count: number | undefined): VimOperatorTarget {
  return {
    basisDigest: basisDigest(editor),
    range: currentLineRange(editor, count),
    shape: VimResolvedTargetShapes.Linewise,
  };
}

function lineEndTarget(editor: EditorState, count: number | undefined): VimOperatorTarget {
  const row = lastCountedRow(editor, count);
  return {
    basisDigest: basisDigest(editor),
    range: {
      start: cursorIndex(editor),
      end: lineStartTextIndex(editor.lines, row) + editableLineLength(editor.lines, row),
    },
    shape: VimResolvedTargetShapes.Charwise,
  };
}

function registerFromRange(
  editor: EditorState,
  target: VimOperatorTarget,
  operation: string,
): RegisterState {
  const kind = registerKind(target.shape);
  return {
    ...rangeRegister(editor, target.range, kind),
    source: {
      basisDigest: target.basisDigest,
      operation,
      rangeStart: target.range.start,
      rangeEnd: target.range.end,
    },
  };
}

function withRegisters(
  previous: EditorState,
  editor: EditorState,
  name: string | undefined,
  register: RegisterState,
): EditorState {
  if (name === REGISTER_BLACK_HOLE) {
    return { ...editor, register: previous.register, registers: previous.registers };
  }
  const registers = {
    ...(editor.registers ?? {}),
    [REGISTER_UNNAMED]: register,
    ...(name == null ? {} : { [name]: register }),
  };
  return {
    ...editor,
    register,
    registers,
  };
}

function selectedRegister(
  editor: EditorState,
  name: string | undefined,
): RegisterState | undefined {
  return name == null ? editor.register : editor.registers?.[name];
}

function withRepeat(
  editor: EditorState,
  syntax: VimChordSyntax,
  options: VimExecutionOptions,
  facts: VimRepeatFacts,
): EditorState {
  return options.recordRepeat ?? RECORD_REPEAT_DEFAULT
    ? {
      ...editor,
      lastVimEdit: {
        keys: syntax.keys,
        ...(editor.mode === INSERT_MODE ? { change: beginChangeRepeat(editor, syntax.modeSwitch) } : {}),
        description: repeatDescription(syntax),
        replayPolicy: 'resolve-current-basis',
        ...(facts.sourceBasisDigest == null ? {} : { sourceBasisDigest: facts.sourceBasisDigest }),
        ...(facts.target == null ? {} : { target: facts.target }),
      },
    }
    : editor;
}

function repeatFactsForBasis(editor: EditorState): VimRepeatFacts {
  return { sourceBasisDigest: basisDigest(editor) };
}

function repeatFactsForTarget(target: VimOperatorTarget): VimRepeatFacts {
  return {
    sourceBasisDigest: target.basisDigest,
    target: {
      basisDigest: target.basisDigest,
      rangeEnd: target.range.end,
      rangeStart: target.range.start,
      shape: target.shape,
    },
  };
}

function repeatDescription(syntax: VimChordSyntax): string {
  return `${syntax.family}:${syntax.operator ?? REGISTER_TEXT_EMPTY}:${syntax.motion ?? REGISTER_TEXT_EMPTY}`;
}

function clearVimPending(editor: EditorState): EditorState {
  return {
    ...editor,
    pendingVimKeys: undefined,
    pendingNormal: undefined,
  };
}

function registerKind(shape: VimResolvedTargetShape): RegisterKind {
  return shape === VimResolvedTargetShapes.Linewise ? RegisterKinds.Line : RegisterKinds.Char;
}

function rangeRegister(editor: EditorState, range: VimTextRange, kind: RegisterKind): RegisterState {
  const text = editorText(editor);
  const start = Math.max(0, Math.min(range.start, range.end));
  const end = Math.max(start, Math.min(text.length, Math.max(range.start, range.end)));
  return registerPayload(text, start, end, kind);
}

function deletionRangeForTarget(
  editor: EditorState,
  target: VimOperatorTarget,
): VimTextRange {
  if (target.shape !== VimResolvedTargetShapes.Linewise) {
    return target.range;
  }
  const text = editorText(editor);
  const { start, end } = target.range;
  // A terminated row owns its newline. The empty row after it has no separator of its own.
  const terminated = end > start && text.endsWith(LINE_FEED, end);
  return end === text.length && start > 0 && !terminated
    ? { start: start - lineSeparatorAt(text, start).length, end }
    : target.range;
}

function cursorIndex(editor: EditorState): number {
  return lineStartTextIndex(editor.lines, editor.cursorRow) + editor.cursorCol;
}

function basisDigest(editor: EditorState): string {
  return vimMotionBasisDigest(editor.lines);
}
