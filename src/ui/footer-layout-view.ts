import type { FooterSurfaceFacts, FooterTextSpan } from '../app/workspace/footer-observation.js';
import { I18N_TEXT_DIRECTION, type I18nDirection } from '../ports/i18n.js';
import { createSurface, stringToSurface, type Surface } from '@flyingrobots/bijou';
import { stripAnsi } from '@flyingrobots/bijou-tui';
import type { JeditStyleToken } from './jedit-theme.js';
import { emphasizeFooterSpans } from './footer-cell-style.js';
import { placeFooterSides } from './footer-sides.js';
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
  /** The counts to emphasize, as spans of both `globalSummary` and `globalCompact`. */
  readonly globalEmphasis: readonly FooterTextSpan[];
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
  if (!compact) paintGlobalRow(surface, options);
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

/** Paint the one-line summary a compact row keeps beside its local side, with its counts emphasized. */
function paintCompactSummary(surface: Surface, options: FooterLayoutViewOptions, globalWidth: number): void {
  const { presentation: { direction, globalCompact, globalEmphasis, normalToken }, width, background } = options;
  if (globalWidth <= 0) return;
  const bounds = { row: LOCAL_ROW, x: direction === I18N_TEXT_DIRECTION.Rtl ? 0 : width - globalWidth, width: globalWidth };
  paintLine(surface, `${GAP}${globalCompact}`, bounds, background);
  emphasizeFooterSpans(surface, bounds, { text: globalCompact, x: GAP.length }, globalEmphasis, normalToken);
}

function paintGlobalRow(surface: Surface, options: FooterLayoutViewOptions): void {
  const { presentation, width, background } = options;
  const bounds = { row: GLOBAL_ROW, x: 0, width };
  const sides = placeFooterSides(globalLeftSide(presentation, width), presentation.globalSummary, {
    width, direction: presentation.direction, rightLimit: halfFooterWidth(width),
  });
  paintLine(surface, sides.line, bounds, background);
  emphasizeFooterSpans(surface, bounds, sides.right, presentation.globalEmphasis, presentation.normalToken);
}

function paintLocal(surface: Surface, options: FooterLayoutViewOptions): void {
  const { presentation, width } = options;
  const compact = presentation.hidden || presentation.layout === FOOTER_LAYOUT.Compact;
  const globalWidth = footerGlobalWidth({ width, summary: presentation.globalCompact, compact });
  const rtl = presentation.direction === I18N_TEXT_DIRECTION.Rtl;
  paintLocalObservation(surface, { ...presentation.focused, x: rtl ? globalWidth : 0 }, width - globalWidth, options);
  paintCompactSummary(surface, options, globalWidth);
}

function paintPaneStatuses(surface: Surface, options: FooterLayoutViewOptions): void {
  for (const observation of options.presentation.surfaces) {
    const inset = observation.x > 0 ? 1 : 0;
    if (inset > 0) paintLine(surface, PANE_DIVIDER, { row: LOCAL_ROW, x: observation.x, width: inset }, options.background);
    paintLocalObservation(surface, { ...observation, x: observation.x + inset }, observation.width - inset, options);
  }
}

function paintLocalObservation(surface: Surface, observation: FooterSurfaceObservation, width: number, options: FooterLayoutViewOptions): void {
  const { activeToken, normalToken, direction } = options.presentation;
  const { label, emphasis = '' } = observation;
  const { detail, limit } = localDetail(observation, width);
  const bounds = { row: LOCAL_ROW, x: observation.x, width };
  const prefix = [label, emphasis].filter(Boolean).join(' ');
  const { line, left, right } = placeFooterSides(
    localLeftSide(`${prefix} `, observation.identity, width - detailRoom(detail, limit)), detail, { width, direction, rightLimit: limit },
  );
  paintLine(surface, line, bounds, options.background);
  if (observation.active) emphasizeFooterSpans(surface, bounds, left, [{ start: 0, end: label.length }], activeToken);
  emphasizeFooterSpans(surface, bounds, left, [{ start: prefix.length - emphasis.length, end: prefix.length }], normalToken);
  if (observation.detailEmphasized) emphasizeFooterSpans(surface, bounds, right, [{ start: 0, end: detail.length }], normalToken);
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
  paintCompactSummary(surface, options, globalWidth);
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

interface FooterLocalDetail {
  readonly detail: string;
  /** The most cells the detail may take. */
  readonly limit: number;
}

/** A detail shares the row with the identity, except one the user has to read: that one comes first. */
function localDetail({ label, detail, detailShort }: FooterSurfaceObservation, width: number): FooterLocalDetail {
  if (detailShort == null) return { detail, limit: halfFooterWidth(width) };
  const limit = Math.max(0, width - GAP.length);
  return { detail: visibleLineLength(label) + visibleLineLength(detail) <= limit ? detail : detailShort, limit };
}

function detailRoom(detail: string, limit: number): number {
  const cells = Math.min(visibleLineLength(detail), limit);
  return cells === 0 ? 0 : cells + GAP.length;
}

function localLeftSide(prefix: string, identity: string, width: number): string {
  return `${prefix}${clipFooterIdentity(identity, width - visibleLineLength(prefix))}`.trimEnd();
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
  paintCompactSummary(surface, options, globalWidth);
}
