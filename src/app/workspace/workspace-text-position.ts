import {
  byteOffsetFromUtf16Offset,
  makeLineColumn,
  makeUtf16Offset,
  makeZeroBasedLineIndex,
} from '../../domain/graph-rope-coordinates.js';
import type {
  ByteOffset,
  CoordinateResult,
  LineColumn,
} from '../../domain/graph-rope-types.js';
import { joinLines } from '../editor-lines.js';

const FIRST_LINE = 0;
const FIRST_COLUMN = 0;
const CARRIAGE_RETURN = '\r';
const LINE_FEED = '\n';
const HIGH_SURROGATE_START = 0xd800;
const HIGH_SURROGATE_END = 0xdbff;
const LOW_SURROGATE_START = 0xdc00;
const LOW_SURROGATE_END = 0xdfff;

export interface TextPosition {
  readonly row: number;
  readonly column: number;
}

export function positionAfterInsertedText(
  position: TextPosition,
  insertText: string,
): TextPosition {
  const lines = insertText.split(LINE_FEED);
  if (lines.length === 1) {
    return {
      row: position.row,
      column: position.column + insertText.length,
    };
  }
  return {
    row: position.row + lines.length - 1,
    column: lines[lines.length - 1]?.length ?? FIRST_COLUMN,
  };
}

export function editableLineLength(lines: readonly string[], row: number): number {
  const line = lines[row] ?? '';
  return row + 1 < lines.length && line.endsWith(CARRIAGE_RETURN) ? line.length - 1 : line.length;
}

export function previousTextPosition(
  lines: readonly string[],
  position: TextPosition,
): TextPosition {
  const row = clampRow(lines, position.row);
  const line = lines[row] ?? '';
  const column = Math.max(FIRST_COLUMN, Math.min(position.column, editableLineLength(lines, row)));
  if (column > FIRST_COLUMN) {
    return {
      row,
      column: previousUtf16Boundary(line, column),
    };
  }
  if (row === FIRST_LINE) {
    return {
      row,
      column: FIRST_COLUMN,
    };
  }
  return {
    row: row - 1,
    column: editableLineLength(lines, row - 1),
  };
}

export function byteOffsetForTextPosition(
  lines: readonly string[],
  position: TextPosition,
): ByteOffset {
  const lineColumn = lineColumnForTextPosition(lines, position);
  // Host records split only at LF. Re-parsing the joined snapshot as graph lines
  // would treat embedded CR as a break and shift edits onto the wrong row.
  const offset = lines.slice(FIRST_LINE, lineColumn.line.value).reduce(
    (sum, line) => sum + line.length + LINE_FEED.length,
    lineColumn.columnUtf16.value,
  );
  const utf16 = requiredCoordinate(makeUtf16Offset(offset), 'UI position is not a valid UTF-16 offset');
  return requiredCoordinate(
    byteOffsetFromUtf16Offset(joinLines(lines), utf16),
    'UI line-column does not identify a UTF-8 boundary',
  );
}

export function lineColumnForTextPosition(
  lines: readonly string[],
  position: TextPosition,
): LineColumn {
  const row = clampRow(lines, position.row);
  const column = Math.max(FIRST_COLUMN, Math.min(position.column, editableLineLength(lines, row)));
  return makeLineColumn(
    requiredCoordinate(makeZeroBasedLineIndex(row), 'UI row is not a valid line index'),
    requiredCoordinate(makeUtf16Offset(column), 'UI column is not a valid UTF-16 offset'),
  );
}

export function nextByteOffset(
  lines: readonly string[],
  position: TextPosition,
): ByteOffset {
  const row = clampRow(lines, position.row);
  const line = lines[row] ?? '';
  const column = nextUtf16Boundary(line, position.column);
  return byteOffsetForTextPosition(lines, { row, column });
}

export function previousByteOffset(
  lines: readonly string[],
  position: TextPosition,
): ByteOffset {
  return byteOffsetForTextPosition(lines, previousTextPosition(lines, position));
}

function clampRow(lines: readonly string[], row: number): number {
  return Math.max(FIRST_LINE, Math.min(row, Math.max(FIRST_LINE, lines.length - 1)));
}

/** Include the entire scalar when a Vim range meets the middle of a surrogate pair. */
export function enclosingScalarRange(text: string, start: number, end: number) {
  const splitsPair = (offset: number) => isHighSurrogate(text.charCodeAt(offset - 1)) && isLowSurrogate(text.charCodeAt(offset));
  return {
    start: splitsPair(start) ? start - 1 : start,
    end: splitsPair(end) ? end + 1 : end,
  };
}

/** Snap a projected column inside a scalar to the start of that scalar. */
export function clampUtf16Boundary(line: string, column: number): number {
  const clamped = Math.max(FIRST_COLUMN, Math.min(column, line.length));
  return enclosingScalarRange(line, clamped, clamped).start;
}

export function nextUtf16Boundary(line: string, column: number): number {
  const clamped = Math.max(FIRST_COLUMN, Math.min(column, line.length));
  if (clamped >= line.length) {
    return line.length;
  }
  return isHighSurrogate(line.charCodeAt(clamped)) && isLowSurrogate(line.charCodeAt(clamped + 1))
    ? clamped + 2
    : clamped + 1;
}

export function previousUtf16Boundary(line: string, column: number): number {
  const clamped = Math.max(FIRST_COLUMN, Math.min(column, line.length));
  if (clamped <= FIRST_COLUMN) {
    return FIRST_COLUMN;
  }
  return isLowSurrogate(line.charCodeAt(clamped - 1)) && isHighSurrogate(line.charCodeAt(clamped - 2))
    ? clamped - 2
    : clamped - 1;
}

function isHighSurrogate(value: number): boolean {
  return value >= HIGH_SURROGATE_START && value <= HIGH_SURROGATE_END;
}

function isLowSurrogate(value: number): boolean {
  return value >= LOW_SURROGATE_START && value <= LOW_SURROGATE_END;
}

function requiredCoordinate<TValue>(result: CoordinateResult<TValue>, message: string): TValue {
  if (!result.ok) {
    throw new WorkspaceTextCoordinateError(message);
  }
  return result.value;
}

export class WorkspaceTextCoordinateError extends Error {
  public constructor(message: string) {
    super(message);
    this.name = 'WorkspaceTextCoordinateError';
  }
}
