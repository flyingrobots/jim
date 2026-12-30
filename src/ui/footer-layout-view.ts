import type { FooterSurfaceFacts } from '../app/workspace/footer-observation.js';
import { I18N_TEXT_DIRECTION, type I18nDirection } from '../ports/i18n.js';
import { createSurface, stringToSurface, stripAnsi, type Surface } from '@flyingrobots/bijou';
import { clipToWidth } from '@flyingrobots/bijou-tui';
import type { JeditStyleToken } from './jedit-theme.js';
import { emphasizeFooterPhrases } from './footer-cell-style.js';
import { FILE_FILTER_PROMPT_LABEL, renderFileSearchInput, type FileSearchInputOptions } from './file-search-input.js';
import { FOOTER_GAP, FOOTER_LAYOUT, footerLayoutRows, footerGlobalWidth, halfFooterWidth, type FooterLayout } from './footer-layout.js';
import { visibleLineLength, fitLine } from './fit-line.js';
import { renderWorkspaceCommandLineFooter, type WorkspaceCommandLineFooterRenderState } from './workspace-command-line-footer.js';
const PANE_DIVIDER = '│';

export interface FooterSurfaceObservation extends FooterSurfaceFacts {
  readonly x: number;
  readonly width: number;
}
export interface FooterPresentation {
  readonly layout: FooterLayout;
  readonly direction: I18nDirection;
  readonly surfaces: readonly FooterSurfaceObservation[];
  readonly focused: FooterSurfaceObservation;
  readonly workspace: string;
  readonly globalSummary: string;
  /** Jim's status segments, painted before the workspace path on the global row when they all fit beside it. */
  readonly statusSegments?: readonly string[];
  readonly globalCompact: string;
  readonly activeToken: JeditStyleToken;
  readonly normalToken: JeditStyleToken;
  readonly mutedToken: JeditStyleToken;
  readonly globalEmphasis: readonly string[];
  readonly filterInput?: FileSearchInputOptions;
  readonly hidden?: boolean;
}
export interface FooterLayoutViewOptions {
  readonly presentation: FooterPresentation;
  readonly width: number;
  readonly background: JeditStyleToken;
  readonly command?: WorkspaceCommandLineFooterRenderState;
}
const ONE_ROW = 1;
const LOCAL_ROW = 0;
const GLOBAL_ROW = 1;
const GAP = FOOTER_GAP;

/** Text keeps its own foreground; the ground it sits on belongs to the caller. */
function onCallerBackground(options: FooterLayoutViewOptions): FooterLayoutViewOptions {
  const { presentation, background: { bg, bgRGB } } = options;
  return {
    ...options,
    background: { ...presentation.mutedToken, bg, bgRGB },
    presentation: { ...presentation, normalToken: { ...presentation.normalToken, bg, bgRGB } },
  };
}

export function renderFooterLayout(request: FooterLayoutViewOptions): Surface {
  const options = onCallerBackground(request);
  const { presentation, width, background } = options;
  const surface = createSurface(width, presentation.hidden ? ONE_ROW : footerLayoutRows(presentation.layout));
  surface.fill({ char: ' ', fg: background.fg, fgRGB: background.fgRGB, bg: background.bg, bgRGB: background.bgRGB });
  if (width <= 0) return surface;
  const compact = presentation.hidden || presentation.layout === FOOTER_LAYOUT.Compact;
  if (presentation.filterInput != null) paintFilter(surface, options);
  else if (options.command != null) paintCommand(surface, options);
  else if (presentation.layout === FOOTER_LAYOUT.PerPane) paintPaneStatuses(surface, options);
  else paintLocal(surface, options);
  if (!compact) {
    const globalLine = joinFooterSides(globalLeftSide(presentation, width), presentation.globalSummary, width, presentation.direction);
    paintLine(surface, globalLine, { row: GLOBAL_ROW, x: 0, width }, background);
  }
  paintGlobalEmphasis(surface, options);
  return surface;
}

/**
 * The status segments lead the global row, but the workspace path stays whole:
 * trailing segments are dropped until the row fits.
 */
function globalLeftSide(presentation: FooterPresentation, width: number): string {
  const room = width - Math.min(visibleLineLength(presentation.globalSummary), halfFooterWidth(width)) - GAP.length;
  const segments = [...(presentation.statusSegments ?? [])];
  while (segments.length > 0 && visibleLineLength([...segments, presentation.workspace].join(GAP)) > room) segments.pop();
  return [...segments, presentation.workspace].filter(Boolean).join(GAP);
}

function paintLocal(surface: Surface, options: FooterLayoutViewOptions): void {
  const { presentation, width, background } = options;
  const compact = presentation.hidden || presentation.layout === FOOTER_LAYOUT.Compact;
  const globalWidth = footerGlobalWidth({ width, summary: presentation.globalCompact, compact });
  const localWidth = width - globalWidth;
  const rtl = presentation.direction === I18N_TEXT_DIRECTION.Rtl;
  paintLocalObservation(surface, { ...presentation.focused, x: rtl ? globalWidth : 0 }, localWidth, options);
  if (compact) paintLine(surface, fitLine(`${GAP}${presentation.globalCompact}`, globalWidth),
    { row: LOCAL_ROW, x: rtl ? 0 : localWidth, width: globalWidth }, background);
}

function paintPaneStatuses(surface: Surface, options: FooterLayoutViewOptions): void {
  for (const observation of options.presentation.surfaces) {
    const inset = observation.x > 0 ? 1 : 0;
    if (inset > 0) paintLine(surface, PANE_DIVIDER, { row: LOCAL_ROW, x: observation.x, width: inset }, options.background);
    paintLocalObservation(surface, { ...observation, x: observation.x + inset }, observation.width - inset, options);
  }
}

function paintLocalObservation(surface: Surface, observation: FooterSurfaceObservation, width: number, options: FooterLayoutViewOptions): void {
  const text = localObservationLine(observation, width, options.presentation.direction);
  paintLine(surface, text, { row: LOCAL_ROW, x: observation.x, width }, options.background);
  if (observation.active) emphasizeFooterPhrases(surface, { row: LOCAL_ROW, x: observation.x, width },
    [observation.label], options.presentation.activeToken);
  emphasizeFooterPhrases(surface, { row: LOCAL_ROW, x: observation.x, width },
    [observation.emphasis ?? '', observation.detailEmphasized ? observation.detail : ''].filter(Boolean), options.presentation.normalToken);
}

function paintCommand(surface: Surface, options: FooterLayoutViewOptions): void {
  if (options.command == null) return;
  const compact = options.presentation.layout === FOOTER_LAYOUT.Compact;
  const globalWidth = footerGlobalWidth({ width: options.width, summary: options.presentation.globalCompact, compact });
  const command = renderWorkspaceCommandLineFooter(options.command, options.width - globalWidth, options.presentation.normalToken);
  const rtl = options.presentation.direction === I18N_TEXT_DIRECTION.Rtl;
  for (let x = 0; x < command.width; x += 1) {
    surface.set(x + (rtl ? globalWidth : 0), LOCAL_ROW, command.get(x, LOCAL_ROW));
  }
  if (compact) {
    paintLine(surface, `${GAP}${options.presentation.globalCompact}`,
      { row: LOCAL_ROW, x: rtl ? 0 : options.width - globalWidth, width: globalWidth }, options.background);
  }
}

function paintLine(surface: Surface, text: string, bounds: { row: number; x: number; width: number }, token: JeditStyleToken): void {
  const { row, x, width } = bounds;
  const line = stringToSurface(fitLine(text, width), width, ONE_ROW);
  for (let column = 0; column < line.width; column += 1) {
    const cell = line.get(column, 0);
    line.set(column, 0, { ...cell, fg: token.fg, fgRGB: token.fgRGB, bg: token.bg, bgRGB: token.bgRGB });
  }
  surface.blit(line, x, row);
}

export function joinFooterSides(left: string, right: string, width: number, direction: I18nDirection = I18N_TEXT_DIRECTION.Ltr): string {
  if (right.length === 0) return direction === I18N_TEXT_DIRECTION.Rtl ? fitRight(left, width) : clipToWidth(left, width);
  const rightWidth = Math.min(visibleLineLength(right), halfFooterWidth(width));
  const leftWidth = Math.max(0, width - rightWidth - GAP.length);
  return direction === I18N_TEXT_DIRECTION.Rtl
    ? `${fitLine(right, rightWidth)}${GAP}${fitRight(left, leftWidth)}`
    : `${fitLine(left, leftWidth)}${GAP}${clipToWidth(right, rightWidth)}`;
}

function localObservationLine(observation: FooterSurfaceObservation, width: number, direction: I18nDirection): string {
  const detailWidth = Math.min(visibleLineLength(observation.detail), halfFooterWidth(width));
  const gapWidth = detailWidth === 0 ? 0 : GAP.length;
  const prefix = [observation.label, observation.emphasis].filter(Boolean).join(' ');
  const identityWidth = Math.max(0, width - detailWidth - gapWidth - visibleLineLength(prefix) - 1);
  const identity = clipFooterIdentity(observation.identity, identityWidth);
  return joinFooterSides(`${prefix} ${identity}`.trimEnd(), observation.detail, width, direction);
}

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** Keep the longest suffix that fits. Terminal sequences take no cells, so they go before anything is cut. */
export function clipFooterIdentity(identity: string, width: number): string {
  if (width <= 0) return '';
  if (visibleLineLength(identity) <= width) return identity;
  const text = stripAnsi(identity);
  let room = width - 1;
  let start = text.length;
  for (const { segment, index } of Array.from(GRAPHEMES.segment(text)).reverse()) {
    room -= visibleLineLength(segment);
    if (room < 0) break;
    start = index;
  }
  return `…${text.slice(start)}`;
}

function paintFilter(surface: Surface, options: FooterLayoutViewOptions): void {
  const input = options.presentation.filterInput;
  if (input == null) return;
  const compact = options.presentation.hidden || options.presentation.layout === FOOTER_LAYOUT.Compact;
  const globalWidth = footerGlobalWidth({ width: options.width, summary: options.presentation.globalCompact, compact });
  const width = options.width - globalWidth;
  const rtl = options.presentation.direction === I18N_TEXT_DIRECTION.Rtl;
  surface.blit(renderFileSearchInput({ ...input, label: FILE_FILTER_PROMPT_LABEL, width }), rtl ? globalWidth : 0, LOCAL_ROW);
  if (globalWidth > 0) paintLine(surface, `${GAP}${options.presentation.globalCompact}`,
    { row: LOCAL_ROW, x: rtl ? 0 : width, width: globalWidth }, options.background);
}

function paintGlobalEmphasis(surface: Surface, options: FooterLayoutViewOptions): void {
  const row = surface.height - 1;
  emphasizeFooterPhrases(surface, { row, x: 0, width: options.width }, options.presentation.globalEmphasis, options.presentation.normalToken);
  if (options.presentation.filterInput != null && row !== LOCAL_ROW) {
    emphasizeFooterPhrases(surface, { row: LOCAL_ROW, x: halfFooterWidth(options.width), width: options.width - halfFooterWidth(options.width) },
      options.presentation.globalEmphasis, options.presentation.normalToken);
  }
}

function fitRight(text: string, width: number): string {
  const clipped = clipToWidth(text, width);
  return `${' '.repeat(Math.max(0, width - visibleLineLength(clipped)))}${clipped}`;
}
