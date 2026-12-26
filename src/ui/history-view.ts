import { createSurface, stringToSurface, type Surface } from '@flyingrobots/bijou';
import { historyView, MORE_PAGES } from './history-observation.js';
import type { JeditStyleToken, JeditTheme } from './jedit-theme.js';

export { historyView };

type View = ReturnType<typeof historyView>;
const START = 0;
const LINE = 1;
const WIDE = 80;
const DRAWER = 40;
const PREVIEW_HEIGHT = 4;
const DIFF_START = 2;
const DIFF_PREFIX = 2;
const MAX_SPACE_ESCAPES = 4;
const SUMMARY_HEIGHT = 3;
const FOOTER_HEIGHT = 3;
const MINIMUM = 12;
const EXIT_HINT = 'Esc close';
const CONTROL_ESCAPES = new Map([
  ['\\', '\\\\'], ['\n', '\\n'], ['\r', '\\r'], ['\t', '\\t'],
]);
const HEX = 16;
const ESCAPE_DIGITS = 4;

function visibleLiteral(char: string) {
  return CONTROL_ESCAPES.get(char) ?? '\\u' + char.charCodeAt(START).toString(HEX).padStart(ESCAPE_DIGITS, '0');
}

function visibleText(label: string) {
  return label.replace(/[\\\u0000-\u001f\u007f-\u00a0\u1680\u2000-\u200b\u2028\u2029\u202f\u205f\u3000\ufeff]/gu, visibleLiteral);
}

function previewText(label: string, line: number) {
  const prefix = line >= DIFF_START ? DIFF_PREFIX : START;
  const body = visibleText(label.slice(prefix));
  const trimmed = body.trimEnd();
  const count = body.length - trimmed.length;
  const spaces = count > MAX_SPACE_ESCAPES ? '\\s{' + count + '}' : '\\s'.repeat(count);
  return label.slice(START, prefix) + trimmed + spaces;
}

interface Column {
  screen: Surface;
  x: number;
  width: number;
  token: JeditStyleToken;
  format?: (label: string, line: number) => string;
}

function paint(column: Column, line: number, label: string) {
  const { screen, x, width, token } = column;
  const plain = (column.format ?? visibleText)(label, line);
  const strip = stringToSurface(plain, width, LINE);
  for (let i = START; i < width; i++) {
    screen.set(x + i, line, { ...strip.get(i, START), fg: token.fg, bg: token.bg });
  }
}

function paintList(column: Column, start: number, count: number, view: View) {
  const offset = Math.max(START, view.index - count + LINE);
  const rows = view.labels.slice(offset, offset + count);
  rows.forEach((label, index) => paint(column, start + index, label));
}

function detailWindow(view: View) {
  const text = view.details.join(' · ');
  const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
  return Array.from(segmenter.segment(text), item => item.segment).slice(view.detailOffset).join('');
}

function paintDrawer(column: Column, top: number, view: View) {
  const bottom = column.screen.height - FOOTER_HEIGHT;
  view.summary.forEach((label, index) => paint(column, top + index, label));
  const status = top + SUMMARY_HEIGHT;
  const room = bottom - status;
  const facts = view.coverage.filter(label => label !== MORE_PAGES).slice(START, Math.max(LINE, room - LINE));
  facts.forEach((label, index) => paint(column, status + index, label));
  paintList(column, status + facts.length, room - facts.length, view);
  paint(column, bottom, view.inspection);
  paint(column, bottom + LINE, detailWindow(view));
  const footer = view.coverage.includes(MORE_PAGES) ? EXIT_HINT + ' · ' + MORE_PAGES : EXIT_HINT;
  paint(column, column.screen.height - LINE, footer);
}

export function renderHistoryView(view: View, theme: JeditTheme, width: number, height: number) {
  const screen = createSurface(width, height);
  const wide = width >= WIDE;
  const x = wide ? width - DRAWER : START;
  const drawer = { screen, x, width: width - x, token: theme.surface.drawer };
  const preview = { screen, x: START, width: wide ? x : width, token: theme.surface.workspace, format: previewText };
  const top = wide || height < MINIMUM ? START : PREVIEW_HEIGHT;
  if (height < MINIMUM) {
    const lines = [...view.summary, 'Too small', view.inspection];
    lines.slice(START, height - LINE).forEach((line, index) => paint(drawer, index, line));
    paint(drawer, height - LINE, EXIT_HINT);
    return screen;
  }
  view.preview.forEach((line, index) => paint(preview, index, line));
  paintDrawer(drawer, top, view);
  return screen;
}
