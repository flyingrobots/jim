import { createSurface, stringToSurface, type Surface } from '@flyingrobots/bijou';
import { clipToWidth } from '@flyingrobots/bijou-tui';
import type { FileSearchState } from '../app/workspace/file-search.js';
import type { JeditTheme, JeditStyleToken } from './jedit-theme.js';
import { fitLine, visibleLineLength } from './fit-line.js';
import { leftmostVisibleOffset, sourceCellOffset, sourceCells, sourceGlyphAt } from './source-cells.js';

const INPUT_HEIGHT = 1;
const MIN_INPUT_WIDTH = 1;
const EMPTY_INPUT = '';
export const FILE_FILTER_PROMPT_LABEL = '/';
const LABEL_SUFFIX = ': ';
const CHARACTER_STEP = 1;

export interface FileSearchInputOptions {
  readonly state: FileSearchState;
  readonly label: string;
  readonly placeholder: string;
  readonly focused: boolean;
  readonly width: number;
  readonly theme: JeditTheme;
}

interface FileSearchInputWindow {
  readonly prefix: string;
  readonly prefixWidth: number;
  readonly text: string;
  readonly startOffset: number;
  readonly cursorColumn: number;
}

export function renderFileSearchInput(options: FileSearchInputOptions): Surface {
  if (options.width <= 0) return createSurface(0, INPUT_HEIGHT);
  const window = inputWindow(options);
  const content = options.state.input.length === 0
    ? clipToWidth(options.placeholder, options.width - window.prefixWidth)
    : window.text;
  const surface = stringToSurface(fitLine(`${window.prefix}${content}`, options.width), options.width, INPUT_HEIGHT);
  applyInputToken(surface, fileSearchInputToken(options.theme));
  if (options.focused && window.cursorColumn < options.width) {
    const cell = surface.get(window.cursorColumn, 0);
    surface.set(window.cursorColumn, 0, { ...cell, ...inputCellStyle(options.theme.cursor.insert), empty: false });
  }
  return surface;
}

function inputWindow(options: FileSearchInputOptions): FileSearchInputWindow {
  const label = options.label === FILE_FILTER_PROMPT_LABEL ? FILE_FILTER_PROMPT_LABEL : `${options.label}${LABEL_SUFFIX}`;
  const prefix = clipToWidth(label, Math.max(0, options.width - MIN_INPUT_WIDTH));
  const prefixWidth = visibleLineLength(prefix);
  const capacity = Math.max(MIN_INPUT_WIDTH, options.width - prefixWidth);
  const { input } = options.state;
  const cursor = cursorOffset(options.state);
  const startOffset = leftmostVisibleOffset(input, cursor, capacity);
  return {
    prefix, prefixWidth, startOffset,
    text: Array.from(sourceCells(input, startOffset, capacity), cell => cell.char).join(EMPTY_INPUT),
    cursorColumn: prefixWidth + sourceCellOffset(input, startOffset, cursor),
  };
}

function cursorOffset(state: FileSearchState): number {
  let offset = 0;
  let index = 0;
  for (const scalar of state.input) {
    if (index >= state.cursorIndex) break;
    offset += scalar.length;
    index += CHARACTER_STEP;
  }
  return offset;
}

export function fileSearchCursorAtColumn(options: FileSearchInputOptions, column: number): number {
  const window = inputWindow(options);
  const { input } = options.state;
  let position = window.prefixWidth;
  let offset = window.startOffset;
  while (offset < input.length && column > position) {
    const glyph = sourceGlyphAt(input, offset);
    position += glyph.width;
    offset = glyph.start + glyph.char.length;
  }
  return Array.from(input.slice(0, offset)).length;
}

function applyInputToken(surface: Surface, token: JeditStyleToken): void {
  for (let x = 0; x < surface.width; x += CHARACTER_STEP) {
    surface.set(x, 0, { ...surface.get(x, 0), ...inputCellStyle(token), empty: false });
  }
}

function inputCellStyle(token: JeditStyleToken) {
  return { fg: token.fg, fgRGB: token.fgRGB, bg: token.bg, bgRGB: token.bgRGB, modifiers: token.modifiers == null ? undefined : [...token.modifiers] };
}

function fileSearchInputToken(theme: JeditTheme): JeditStyleToken {
  return theme.surface.currentLine.bg === theme.surface.drawer.bg
    ? theme.surface.workspace
    : theme.surface.currentLine;
}
