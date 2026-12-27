import type { TextWindowReading } from '../ports/text-authority-evidence.js';
import { fitLine } from './fit-line.js';

const ZERO_INDEX = 0;
const MIN_VISIBLE_COUNT = 1;
const MAX_BMP_CODE_POINT = 0xffff;

/** Source columns are UTF-16 offsets. A viewport edge cannot start inside a scalar. */
export function sourceScalarStart(text: string, column: number): number {
  const previous = text.codePointAt(column - 1) ?? ZERO_INDEX;
  return previous > MAX_BMP_CODE_POINT ? column - 1 : column;
}

export function sourceCellOffset(text: string, scrollCol: number, column: number): number {
  const start = sourceScalarStart(text, scrollCol);
  const end = sourceScalarStart(text, column);
  if (end < start) {
    return end - start;
  }
  let cells = end - start;
  for (let index = start; index < end && index < text.length; index += 1) {
    if ((text.codePointAt(index) ?? ZERO_INDEX) > MAX_BMP_CODE_POINT) {
      cells -= 1;
    }
  }
  return cells;
}

type TextWindowLine = TextWindowReading['lines'][number];

export interface SourceWindowLine {
  readonly lineNumber: TextWindowLine['lineNumber'];
  readonly text: TextWindowLine['text'];
}

export interface SourceWindowReading {
  readonly startLine: TextWindowReading['startLine'];
  readonly lineCount: TextWindowReading['lineCount'];
  readonly totalLineCount: TextWindowReading['totalLineCount'];
  readonly hasMoreBefore: TextWindowReading['hasMoreBefore'];
  readonly hasMoreAfter: TextWindowReading['hasMoreAfter'];
  readonly lines: readonly SourceWindowLine[];
}

export interface CreateSourceWindowReadingInput {
  readonly lines: readonly string[];
  readonly startLine: number;
  readonly lineCount: number;
}

export function createSourceWindowReadingFromLines(
  input: CreateSourceWindowReadingInput,
): SourceWindowReading {
  const sourceLines = input.lines.length === ZERO_INDEX ? [''] : input.lines;
  const lineCount = Math.max(MIN_VISIBLE_COUNT, input.lineCount);
  const startLine = clampStartLine(input.startLine, sourceLines.length);
  const lines = sourceLines
    .slice(startLine, startLine + lineCount)
    .map((line, index) => ({
      lineNumber: startLine + index,
      text: line,
    }));

  return {
    startLine,
    lineCount: lines.length,
    totalLineCount: sourceLines.length,
    hasMoreBefore: startLine > ZERO_INDEX,
    hasMoreAfter: startLine + lines.length < sourceLines.length,
    lines,
  };
}

export function sourceWindowRows(
  reading: SourceWindowReading,
  scrollCol: number,
  width: number,
  height: number,
): readonly string[] {
  const safeScrollCol = Math.max(ZERO_INDEX, scrollCol);
  const safeWidth = Math.max(MIN_VISIBLE_COUNT, width);
  const safeHeight = Math.max(MIN_VISIBLE_COUNT, height);
  const rows: string[] = [];

  for (let row = ZERO_INDEX; row < safeHeight; row += 1) {
    const sourceLine = reading.lines[row]?.text ?? '';
    rows.push(fitLine(sourceLine.slice(sourceScalarStart(sourceLine, safeScrollCol)), safeWidth));
  }

  return rows;
}

function clampStartLine(startLine: number, totalLineCount: number): number {
  if (startLine < ZERO_INDEX) {
    return ZERO_INDEX;
  }
  return Math.min(startLine, Math.max(ZERO_INDEX, totalLineCount - MIN_VISIBLE_COUNT));
}
