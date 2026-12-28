import { nextUtf16Boundary, previousUtf16Boundary } from './workspace-text-position.js';
import {
  classifyWordChar,
  wordClassAt,
  editorText,
  lineStartTextIndex,
  WordClasses,
  type WordClass,
} from './editor-editing-core.js';
import type { EditorState } from './editor/model.js';
import type {
  VimTextObjectScope,
  VimTextObjectTarget,
} from './vim-grammar-vocabulary.js';
import {
  type VimResolvedTargetShape,
  type VimTextRange,
  vimMotionBasisDigest,
} from './vim-motion-resolver.js';

export type VimTextObjectObstruction =
  | 'empty-buffer'
  | 'missing-delimiter'
  | 'unsupported-count'
  | 'unsupported-text-object';

export interface VimTextObjectRequest {
  readonly count?: number;
  readonly editor: EditorState;
  readonly scope: VimTextObjectScope;
  readonly target: VimTextObjectTarget;
}

export interface VimResolvedTextObject {
  readonly basisDigest: string;
  readonly count: number;
  readonly scope: VimTextObjectScope;
  readonly target: VimTextObjectTarget;
  readonly targetRange: VimTextRange;
  readonly targetShape: VimResolvedTargetShape;
}

export interface VimTextObjectObstructed {
  readonly basisDigest: string;
  readonly obstruction: VimTextObjectObstruction;
  readonly scope: VimTextObjectScope;
  readonly target: VimTextObjectTarget;
}

export type VimTextObjectResolution =
  | VimResolvedTextObject
  | VimTextObjectObstructed;

interface DelimiterPair {
  readonly close: string;
  readonly open: string;
}

interface CandidateRange {
  readonly end: number;
  readonly start: number;
}

interface ParagraphEndIndexRequest {
  readonly endRow: number;
  readonly includeBlankLine: boolean;
}

const DEFAULT_COUNT = 1;
const FIRST_INDEX = 0;
const INNER_OFFSET = 1;
const EMPTY_LENGTH = 0;
const SCOPE_AROUND: VimTextObjectScope = 'around';
const WORD_TARGET: VimTextObjectTarget = 'word';
const WORD_BIG_TARGET: VimTextObjectTarget = 'WORD';
const PARAGRAPH_TARGET: VimTextObjectTarget = 'paragraph';
const TARGET_DOUBLE_QUOTE: VimTextObjectTarget = 'doubleQuote';
const TARGET_SINGLE_QUOTE: VimTextObjectTarget = 'singleQuote';
const TARGET_BACKTICK: VimTextObjectTarget = 'backtick';
const TARGET_PAREN: VimTextObjectTarget = 'paren';
const TARGET_BRACKET: VimTextObjectTarget = 'bracket';
const TARGET_BRACE: VimTextObjectTarget = 'brace';
const TARGET_ANGLE: VimTextObjectTarget = 'angle';
const LINE_BREAK_TEXT = '\n';
const CRLF = '\r\n';
const ESCAPE_CHARACTER = '\\';

export function resolveVimTextObject(
  request: VimTextObjectRequest,
): VimTextObjectResolution {
  const basisDigest = vimMotionBasisDigest(request.editor.lines);
  const text = editorText(request.editor);
  if (text.length === EMPTY_LENGTH) {
    return obstructedTextObject(request, basisDigest, 'empty-buffer');
  }

  const count = Math.max(DEFAULT_COUNT, request.count ?? DEFAULT_COUNT);
  if (!supportsCount(request.target, count)) {
    return obstructedTextObject(request, basisDigest, 'unsupported-count');
  }

  const range = textObjectRange(request.editor, request.scope, request.target, count);
  if (range == null) {
    return textObjectObstruction(request, basisDigest);
  }

  return {
    basisDigest,
    count,
    scope: request.scope,
    target: request.target,
    targetRange: range,
    targetShape: request.target === PARAGRAPH_TARGET ? 'linewise' : 'charwise',
  };
}

function textObjectRange(
  editor: EditorState,
  scope: VimTextObjectScope,
  target: VimTextObjectTarget,
  count: number,
): VimTextRange | undefined {
  if (target === WORD_TARGET || target === WORD_BIG_TARGET) {
    return wordObjectRange(editor, scope, target, count);
  }
  if (target === PARAGRAPH_TARGET) {
    return paragraphRange(editor, scope, count);
  }
  return delimiterRange(editor, scope, target);
}

function wordObjectRange(
  editor: EditorState,
  scope: VimTextObjectScope,
  target: VimTextObjectTarget,
  count: number,
): VimTextRange | undefined {
  const text = editorText(editor);
  const cursor = cursorIndex(editor);
  if (scope === SCOPE_AROUND && isInlineWhitespace(text[cursor])) {
    return whitespaceAroundRange(text, cursor, target, count);
  }
  const at = scope === SCOPE_AROUND ? nearestWordIndex(text, cursor) : cursor;
  if (at == null || at >= text.length || isLineBreak(text[at])) return undefined;
  return countedWordRange(text, at, target, count, scope);
}

function afterInlineWhitespace(text: string, cursor: number): number {
  let end = cursor;
  while (isInlineWhitespace(text[end])) end += INNER_OFFSET;
  return end;
}

function whitespaceAroundRange(text: string, cursor: number, target: VimTextObjectTarget, count: number): VimTextRange | undefined {
  const { start } = contiguousWordRange(text, cursor, target);
  let end = start;
  for (let step = FIRST_INDEX; step < count; step += INNER_OFFSET) {
    const next = aroundWordEnd(text, end, target);
    if (next == null || next <= end) return undefined;
    end = next;
  }
  return { start, end };
}

function aroundWordEnd(text: string, cursor: number, target: VimTextObjectTarget): number | undefined {
  const at = afterLineBreak(text, cursor);
  const first = afterInlineWhitespace(text, at);
  if (first >= text.length) return undefined;
  const word = afterInlineWhitespace(text, afterLineBreak(text, first));
  if (word >= text.length || isLineBreak(text[word])) return word;
  const { end } = contiguousWordRange(text, word, target);
  return first > at ? end : afterInlineWhitespace(text, end);
}

function afterLineBreak(text: string, cursor: number): number {
  const separator = text.startsWith(CRLF, cursor) ? CRLF : LINE_BREAK_TEXT;
  return text.startsWith(separator, cursor) ? cursor + separator.length : cursor;
}

function nearestWordIndex(text: string, cursor: number): number | undefined {
  const start = afterLineBreak(text, cursor);
  for (let index = start; index < text.length; index = nextUtf16Boundary(text, index)) {
    if (wordClassAt(text, index) !== WordClasses.Space) return index;
    if (text[index] === LINE_BREAK_TEXT) break;
  }
  return undefined;
}

function isLineBreak(char: string | undefined): boolean {
  return char != null && /[\r\n]/.test(char);
}

function wordObjectClass(text: string, index: number, target: VimTextObjectTarget): WordClass | undefined {
  if (isLineBreak(text[index])) return undefined;
  const kind = wordClassAt(text, index);
  return target === WORD_BIG_TARGET && kind === WordClasses.Punct ? WordClasses.Word : kind;
}

function contiguousWordRange(
  text: string,
  index: number,
  target: VimTextObjectTarget,
): VimTextRange {
  const kind = wordObjectClass(text, index, target);
  let start = index;
  let end = nextUtf16Boundary(text, index);
  while (start > FIRST_INDEX) {
    const previous = previousUtf16Boundary(text, start);
    if (wordObjectClass(text, previous, target) !== kind) break;
    start = previous;
  }
  while (end < text.length && wordObjectClass(text, end, target) === kind) {
    end = nextUtf16Boundary(text, end);
  }
  return { start, end };
}

function countedWordRange(
  text: string,
  index: number,
  target: VimTextObjectTarget,
  count: number,
  scope: VimTextObjectScope,
): VimTextRange | undefined {
  let range = contiguousWordRange(text, index, target);
  for (let step = DEFAULT_COUNT; step < count; step += INNER_OFFSET) {
    const next = scope === SCOPE_AROUND ? nearestWordIndex(text, range.end) : afterLineBreak(text, range.end);
    if (next == null || next >= text.length || isLineBreak(text[next])) return undefined;
    range = { start: range.start, end: contiguousWordRange(text, next, target).end };
  }
  return scope === SCOPE_AROUND ? aroundWordRange(text, range) : range;
}

function aroundWordRange(text: string, base: VimTextRange): VimTextRange {
  const end = afterInlineWhitespace(text, base.end);
  if (end > base.end) {
    return { start: base.start, end };
  }
  let start = base.start;
  while (start > FIRST_INDEX && isInlineWhitespace(text[start - INNER_OFFSET])) {
    start -= INNER_OFFSET;
  }
  return { start, end: base.end };
}

function delimiterRange(
  editor: EditorState,
  scope: VimTextObjectScope,
  target: VimTextObjectTarget,
): VimTextRange | undefined {
  const pair = delimiterPair(target);
  if (pair == null) {
    return undefined;
  }
  const text = editorText(editor);
  const pairRange = enclosingDelimiterRange(text, cursorIndex(editor), pair);
  if (pairRange == null) {
    return undefined;
  }
  return scope === SCOPE_AROUND
    ? pairRange
    : {
      start: pairRange.start + INNER_OFFSET,
      end: pairRange.end - INNER_OFFSET,
    };
}

function enclosingDelimiterRange(
  text: string,
  cursor: number,
  pair: DelimiterPair,
): CandidateRange | undefined {
  return pair.open === pair.close
    ? enclosingSymmetricDelimiterRange(text, cursor, pair.open)
    : enclosingPairedDelimiterRange(text, cursor, pair);
}

function enclosingPairedDelimiterRange(
  text: string,
  cursor: number,
  pair: DelimiterPair,
): CandidateRange | undefined {
  const stack: number[] = [];
  let best: CandidateRange | undefined;
  for (let index = FIRST_INDEX; index < text.length; index += INNER_OFFSET) {
    if (text[index] === pair.open) {
      stack.push(index);
    } else if (text[index] === pair.close) {
      const start = stack.pop();
      if (start != null && delimiterContainsCursor(start, index, cursor)) {
        best = narrowerRange(best, { start, end: index + INNER_OFFSET });
      }
    }
  }
  return best;
}

function enclosingSymmetricDelimiterRange(
  text: string,
  cursor: number,
  delimiter: string,
): CandidateRange | undefined {
  let start: number | undefined;
  const rowStart = text.lastIndexOf(LINE_BREAK_TEXT, cursor - INNER_OFFSET) + INNER_OFFSET;
  for (let index = rowStart; index < text.length && text[index] !== LINE_BREAK_TEXT; index += INNER_OFFSET) {
    if (text[index] !== delimiter || isEscapedDelimiter(text, index)) {
      continue;
    }
    if (start == null) {
      start = index;
    } else {
      if (delimiterContainsCursor(start, index, cursor)) {
        return { start, end: index + INNER_OFFSET };
      }
      start = undefined;
    }
  }
  return undefined;
}

function isEscapedDelimiter(text: string, index: number): boolean {
  let backslashes = EMPTY_LENGTH;
  for (
    let cursor = index - INNER_OFFSET;
    cursor >= FIRST_INDEX && text[cursor] === ESCAPE_CHARACTER;
    cursor -= INNER_OFFSET
  ) {
    backslashes += INNER_OFFSET;
  }
  return backslashes % 2 === INNER_OFFSET;
}

function delimiterContainsCursor(
  start: number,
  end: number,
  cursor: number,
): boolean {
  return start <= cursor && cursor <= end;
}

function paragraphRange(
  editor: EditorState,
  scope: VimTextObjectScope,
  count: number,
): VimTextRange {
  const row = editor.cursorRow;
  if (blankLine(editor.lines[row])) return blankParagraphRange(editor, scope, count);
  let startRow = row;
  let endRow = row + INNER_OFFSET;
  while (startRow > FIRST_INDEX && !blankLine(editor.lines[startRow - INNER_OFFSET])) {
    startRow -= INNER_OFFSET;
  }
  while (endRow < editor.lines.length && !blankLine(editor.lines[endRow])) {
    endRow += INNER_OFFSET;
  }
  endRow = countedParagraphEndRow(editor.lines, endRow, count);
  const includeBlank = scope === SCOPE_AROUND && endRow < editor.lines.length;
  return {
    start: lineStartTextIndex(editor.lines, startRow),
    end: paragraphEndIndex(editor, {
      endRow,
      includeBlankLine: includeBlank,
    }),
  };
}

function blankParagraphRange(editor: EditorState, scope: VimTextObjectScope, count: number): VimTextRange {
  const { lines, cursorRow } = editor;
  let start = cursorRow;
  while (start > FIRST_INDEX && blankLine(lines[start - INNER_OFFSET])) start -= INNER_OFFSET;

  // From a blank row, ip counts runs and ap pairs each run with the following paragraph.
  let end = start;
  for (let step = FIRST_INDEX; step < count && end < lines.length; step += INNER_OFFSET) {
    end = rowRunEnd(lines, end);
    if (scope === SCOPE_AROUND && end < lines.length) end = rowRunEnd(lines, end);
  }
  return { start: lineStartTextIndex(lines, start), end: lineStartTextIndex(lines, end) };
}

function rowRunEnd(lines: readonly string[], row: number): number {
  const blank = blankLine(lines[row]);
  let end = row + INNER_OFFSET;
  while (end < lines.length && blankLine(lines[end]) === blank) end += INNER_OFFSET;
  return end;
}

function countedParagraphEndRow(
  lines: readonly string[],
  firstEndRow: number,
  count: number,
): number {
  let endRow = firstEndRow;
  for (let step = DEFAULT_COUNT; step < count && endRow < lines.length; step += INNER_OFFSET) {
    while (endRow < lines.length && blankLine(lines[endRow])) {
      endRow += INNER_OFFSET;
    }
    while (endRow < lines.length && !blankLine(lines[endRow])) {
      endRow += INNER_OFFSET;
    }
  }
  return endRow;
}

function paragraphEndIndex(
  editor: EditorState,
  request: ParagraphEndIndexRequest,
): number {
  const cappedRow = request.includeBlankLine ? request.endRow + INNER_OFFSET : request.endRow;
  const row = Math.min(cappedRow, editor.lines.length);
  if (row >= editor.lines.length) {
    return editorText(editor).length;
  }
  return lineStartTextIndex(editor.lines, row);
}

function delimiterPair(target: VimTextObjectTarget): DelimiterPair | undefined {
  if (target === TARGET_DOUBLE_QUOTE) {
    return { open: '"', close: '"' };
  }
  if (target === TARGET_SINGLE_QUOTE) {
    return { open: "'", close: "'" };
  }
  if (target === TARGET_BACKTICK) {
    return { open: '`', close: '`' };
  }
  return bracketDelimiterPair(target);
}

function bracketDelimiterPair(target: VimTextObjectTarget): DelimiterPair | undefined {
  if (target === TARGET_PAREN) {
    return { open: '(', close: ')' };
  }
  if (target === TARGET_BRACKET) {
    return { open: '[', close: ']' };
  }
  if (target === TARGET_BRACE) {
    return { open: '{', close: '}' };
  }
  return target === TARGET_ANGLE ? { open: '<', close: '>' } : undefined;
}

function textObjectObstruction(
  request: VimTextObjectRequest,
  basisDigest: string,
): VimTextObjectObstructed {
  const obstruction = delimiterPair(request.target) == null &&
    request.target !== WORD_TARGET &&
    request.target !== WORD_BIG_TARGET &&
    request.target !== PARAGRAPH_TARGET
    ? 'unsupported-text-object'
    : 'missing-delimiter';
  return obstructedTextObject(request, basisDigest, obstruction);
}

function obstructedTextObject(
  request: VimTextObjectRequest,
  basisDigest: string,
  obstruction: VimTextObjectObstruction,
): VimTextObjectObstructed {
  return {
    basisDigest,
    obstruction,
    scope: request.scope,
    target: request.target,
  };
}

function narrowerRange(
  current: CandidateRange | undefined,
  next: CandidateRange,
): CandidateRange {
  return current == null || rangeLength(next) < rangeLength(current) ? next : current;
}

function rangeLength(range: CandidateRange): number {
  return range.end - range.start;
}

function cursorIndex(editor: EditorState): number {
  return lineStartTextIndex(editor.lines, editor.cursorRow) + editor.cursorCol;
}

function isInlineWhitespace(char: string | undefined): boolean {
  return char != null && !isLineBreak(char) && classifyWordChar(char) === WordClasses.Space;
}

function blankLine(line: string | undefined): boolean {
  return line == null || line.trim().length === EMPTY_LENGTH;
}

function supportsCount(target: VimTextObjectTarget, count: number): boolean {
  return count === DEFAULT_COUNT ||
    target === WORD_TARGET ||
    target === WORD_BIG_TARGET ||
    target === PARAGRAPH_TARGET;
}
