import type { Cell, Surface } from "@flyingrobots/bijou";
import type {
  SourceHighlightReading,
  SourceHighlightRole,
  SourceHighlightSpan,
} from "../ports/source-highlighter.js";
import type { JeditStyleToken, JeditTheme } from "./jedit-theme.js";
import { sourceCells } from "./source-cells.js";
import type { SourceWindowReading } from "./source-window.js";

const ZERO_INDEX = 0;
const MIN_RENDER_SIZE = 1;

type CellStyle = Pick<Cell, "fg" | "bg" | "fgRGB" | "bgRGB" | "modifiers">;

export interface PaintHighlightedSourceWindowOptions {
  readonly x: number;
  readonly y: number;
  readonly scrollCol: number;
  readonly width: number;
  readonly height: number;
  readonly theme: JeditTheme;
}

export function paintHighlightedSourceWindow(
  surface: Surface,
  reading: SourceWindowReading,
  highlight: SourceHighlightReading | undefined,
  options: PaintHighlightedSourceWindowOptions,
): void {
  const safeScrollCol = Math.max(ZERO_INDEX, options.scrollCol);
  const safeWidth = Math.max(MIN_RENDER_SIZE, options.width);
  const safeHeight = Math.max(MIN_RENDER_SIZE, options.height);

  const spans = visibleSpans(highlight, reading, safeHeight);

  for (let row = ZERO_INDEX; row < safeHeight; row += 1) {
    const sourceLine = reading.lines[row];
    const sourceText = sourceLine?.text ?? "";
    const sourceRow = sourceLine?.lineNumber ?? reading.startLine + row;

    const rowSpans = spansInRows(spans, sourceRow, sourceRow);
    let col = options.x;
    for (const { char, start } of sourceCells(sourceText, safeScrollCol, safeWidth)) {
      const style = sourceHighlightStyleAt(rowSpans, sourceRow, start, options.theme);
      surface.set(col, options.y + row, { char, ...style, empty: false });
      col += 1;
    }
  }
}

// A highlight covers many more rows than are drawn, and every drawn cell looks through its spans.
function visibleSpans(
  highlight: SourceHighlightReading | undefined,
  reading: SourceWindowReading,
  height: number,
): readonly SourceHighlightSpan[] {
  const firstRow = reading.lines[ZERO_INDEX]?.lineNumber ?? reading.startLine;
  return spansInRows(highlight?.spans ?? [], firstRow, firstRow + height);
}

function spansInRows(
  spans: readonly SourceHighlightSpan[],
  firstRow: number,
  lastRow: number,
): readonly SourceHighlightSpan[] {
  return spans.filter(({ range }) => range.start.row <= lastRow && range.end.row >= firstRow);
}

export function sourceHighlightStyleAt(
  spans: readonly SourceHighlightSpan[],
  row: number,
  column: number,
  theme: JeditTheme,
): CellStyle {
  const baseStyle = tokenStyle(theme.surface.workspace);
  for (const span of spans) {
    if (spanContainsCell(span, row, column)) {
      return mergeCellStyles(baseStyle, styleForRole(span.role, theme));
    }
  }
  return baseStyle;
}

function spanContainsCell(
  span: SourceHighlightSpan,
  row: number,
  column: number,
): boolean {
  if (row < span.range.start.row || row > span.range.end.row) {
    return false;
  }
  if (row === span.range.start.row && column < span.range.start.column) {
    return false;
  }
  if (row === span.range.end.row && column >= span.range.end.column) {
    return false;
  }
  return true;
}

function styleForRole(role: SourceHighlightRole, theme: JeditTheme): CellStyle {
  const sourceToken = theme.sourceRoleMap.get(role);
  if (sourceToken == null) {
    return {};
  }
  const token = theme.source.get(sourceToken);
  return token == null ? {} : tokenStyle(token);
}

function tokenStyle(token: JeditStyleToken): CellStyle {
  return {
    fg: token.fg,
    bg: token.bg,
    fgRGB: token.fgRGB,
    bgRGB: token.bgRGB,
    modifiers: token.modifiers == null ? undefined : [...token.modifiers],
  };
}

function mergeCellStyles(base: CellStyle, overlay: CellStyle): CellStyle {
  return {
    fg: overlay.fg ?? base.fg,
    bg: overlay.bg ?? base.bg,
    fgRGB: overlay.fgRGB ?? base.fgRGB,
    bgRGB: overlay.bgRGB ?? base.bgRGB,
    modifiers: overlay.modifiers ?? base.modifiers,
  };
}
