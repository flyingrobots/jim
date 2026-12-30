import type { Cmd } from '@flyingrobots/bijou-tui';
import { joinLines } from './editor-lines.js';
import type { SourceHighlightInput, SourceHighlightReading, SourceHighlighter } from '../ports/source-highlighter.js';

export const SOURCE_HIGHLIGHT_MESSAGE = 'source-highlight';

const HEAD_ID_SEPARATOR = '#';
const NO_MARGIN_ROWS = 0;
const FIRST_ROW = 0;
/** The part of the margin that may be used up before the next rows are requested. */
const MARGIN_USED_BEFORE_REQUEST = 0.5;

export interface SourceHighlightMsg {
  readonly type: typeof SOURCE_HIGHLIGHT_MESSAGE;
  readonly requestId: number;
  readonly info: SourceHighlightReading;
}

export interface SourceHighlightState {
  readonly sourceHighlight?: SourceHighlightReading;
  readonly sourceHighlightLoading: boolean;
  /** Advances when the text or file changes, so an older request's result is not published. */
  readonly sourceHighlightRequestId: number;
  /** The text and rows last answered for. After a failure, the published highlight may hold fewer rows. */
  readonly sourceHighlightCoverage?: SourceHighlightCoverage;
  /** The request the provider is working on, and what it will answer for. Others wait until it settles. */
  readonly sourceHighlightInFlightId?: number;
  readonly sourceHighlightInFlightCoverage?: SourceHighlightCoverage;
}

/** Identifies a text window without keeping its text. */
type SourceHighlightBasis = Pick<NonNullable<SourceHighlightInput['projection']>, 'basisHeadId' | 'byteRange'>;

export interface SourceHighlightCoverage {
  readonly path: string;
  readonly basis?: SourceHighlightBasis;
  readonly startRow: number;
  readonly endRow: number;
}

export interface SourceHighlightEditor {
  readonly path: string;
  readonly lines: readonly string[];
  readonly scrollRow: number;
  readonly projection?: SourceHighlightInput['projection'];
  readonly projectionStartLine?: number;
  readonly requiresProjection?: boolean;
}

export interface SourceHighlightViewport {
  readonly height: number;
}

type RequestedLines = Pick<SourceHighlightInput, 'startLine' | 'lineCount'>;

export type SourceHighlightMessageMapper<M> = (msg: SourceHighlightMsg) => M;

export function beginSourceHighlightRefresh<Model extends SourceHighlightState, M>(
  model: Model,
  editor: SourceHighlightEditor | undefined,
  viewport: SourceHighlightViewport,
  highlighter: SourceHighlighter,
  mapMessage: SourceHighlightMessageMapper<M>,
): [Model, Cmd<M>[]] {
  if (editor == null || (editor.requiresProjection === true && editor.projection == null)) {
    return [clearSourceHighlight(model), []];
  }

  const wanted = coverageOf(editor, viewport, highlighter.marginRows ?? NO_MARGIN_ROWS);
  const current = answersForText(model.sourceHighlightCoverage, wanted) ? model : withoutSourceHighlight(model);
  if (model.sourceHighlightInFlightId != null) {
    return [waitForSourceHighlight(current, wanted), []];
  }
  const requestId = model.sourceHighlightRequestId + 1;
  return [
    Object.assign({}, current, {
      sourceHighlightLoading: true,
      sourceHighlightRequestId: requestId,
      sourceHighlightInFlightId: requestId,
      sourceHighlightInFlightCoverage: wanted,
    }),
    [requestSourceHighlightCmd(requestId, editor, linesToRequest(wanted, editor, viewport, highlighter), highlighter, mapMessage)],
  ];
}

/** Whether a request is due: the rows shown are not highlighted, and no running or waiting request is for this text. */
export function needsSourceHighlight(
  model: SourceHighlightState,
  editor: SourceHighlightEditor,
  viewport: SourceHighlightViewport,
  marginRows: number = NO_MARGIN_ROWS,
): boolean {
  const due = coverageOf(editor, viewport, Math.floor(marginRows * MARGIN_USED_BEFORE_REQUEST));
  const covered = model.sourceHighlight == null ? undefined : model.sourceHighlightCoverage;
  if (covered != null && answersForText(covered, due) && covered.startRow <= due.startRow && covered.endRow >= due.endRow) {
    return false;
  }
  return !pendingForText(model, due);
}

function pendingForText(model: SourceHighlightState, wanted: SourceHighlightCoverage): boolean {
  return model.sourceHighlightLoading
    && model.sourceHighlightInFlightId != null
    && (model.sourceHighlightInFlightId !== model.sourceHighlightRequestId
      || answersForText(model.sourceHighlightInFlightCoverage, wanted));
}

// A running request for the same text is still worth publishing. For any other text it is superseded.
function waitForSourceHighlight<Model extends SourceHighlightState>(model: Model, wanted: SourceHighlightCoverage): Model {
  return pendingForText(model, wanted)
    ? model
    : Object.assign({}, model, {
      sourceHighlightLoading: true,
      sourceHighlightRequestId: model.sourceHighlightRequestId + 1,
    });
}

function answersForText(covered: SourceHighlightCoverage | undefined, wanted: SourceHighlightCoverage): boolean {
  return covered?.basis != null && covered.path === wanted.path && sameProjectionBasis(covered.basis, wanted.basis);
}

function coverageOf(
  editor: SourceHighlightEditor,
  viewport: SourceHighlightViewport,
  marginRows: number,
): SourceHighlightCoverage {
  const { projection } = editor;
  return {
    path: editor.path,
    basis: projection && { basisHeadId: projection.basisHeadId, byteRange: projection.byteRange },
    startRow: Math.max(FIRST_ROW, editor.scrollRow - marginRows),
    endRow: Math.min(editor.scrollRow + viewport.height + marginRows, editor.lines.length),
  };
}

function linesToRequest(
  wanted: SourceHighlightCoverage,
  editor: SourceHighlightEditor,
  viewport: SourceHighlightViewport,
  highlighter: SourceHighlighter,
): RequestedLines {
  const endRow = editor.scrollRow + viewport.height + (highlighter.marginRows ?? NO_MARGIN_ROWS);
  return { startLine: highlightStartLine(editor, wanted.startRow), lineCount: endRow - wanted.startRow };
}

export function sameProjectionBasis(
  left: SourceHighlightBasis | undefined,
  right: SourceHighlightBasis | undefined,
): boolean {
  return left?.basisHeadId === right?.basisHeadId
    && left?.byteRange.startByte === right?.byteRange.startByte
    && left?.byteRange.endByte === right?.byteRange.endByte;
}

export function reduceSourceHighlightMsg<Model extends SourceHighlightState>(model: Model, msg: SourceHighlightMsg): Model {
  if (msg.requestId !== model.sourceHighlightInFlightId) {
    return model;
  }
  const settled = { sourceHighlightInFlightId: undefined, sourceHighlightInFlightCoverage: undefined, sourceHighlightLoading: false };
  return msg.requestId === model.sourceHighlightRequestId
    ? Object.assign({}, model, settled, {
      sourceHighlight: publishedReading(model.sourceHighlight, msg.info),
      sourceHighlightCoverage: model.sourceHighlightInFlightCoverage,
    })
    : Object.assign({}, model, settled);
}

// The colours still held are always for the text just asked about, so a failed answer need not remove them.
function publishedReading(held: SourceHighlightReading | undefined, answer: SourceHighlightReading): SourceHighlightReading {
  const failed = answer.error != null || (answer.partial && answer.spans.length === 0);
  return failed ? held ?? answer : answer;
}

export function shouldRefreshSourceHighlight(previous: SourceHighlightEditor, next: SourceHighlightEditor): boolean {
  return previous.path !== next.path
    || previous.lines !== next.lines
    || previous.scrollRow !== next.scrollRow;
}

function requestSourceHighlightCmd<M>(
  requestId: number,
  editor: SourceHighlightEditor,
  lines: RequestedLines,
  highlighter: SourceHighlighter,
  mapMessage: SourceHighlightMessageMapper<M>,
): Cmd<M> {
  return async () => {
    try {
      return mapMessage({
        type: SOURCE_HIGHLIGHT_MESSAGE,
        requestId,
        info: await highlighter.highlight({
          path: editor.path,
          text: editor.projection?.text ?? joinLines(editor.lines),
          ...lines,
          headId: editor.projection?.basisHeadId ?? `${editor.path}${HEAD_ID_SEPARATOR}${String(requestId)}`,
          tick: requestId,
          textStartLine: editor.projectionStartLine,
          projection: editor.projection,
        }),
      });
    } catch (cause) {
      return mapMessage({
        type: SOURCE_HIGHLIGHT_MESSAGE,
        requestId,
        info: {
          path: editor.path,
          partial: false,
          spans: [],
          projection: editor.projection,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      });
    }
  };
}

function highlightStartLine(editor: SourceHighlightEditor, startRow: number): number {
  const projectionStartLine = editor.projectionStartLine;
  if (projectionStartLine == null || editor.projection == null) {
    return startRow;
  }
  const projectionEndLine = projectionStartLine + editor.projection.text.split('\n').length - 1;
  return Math.max(projectionStartLine, Math.min(startRow, projectionEndLine));
}

// Advancing the request ID keeps a result still in flight from being published over the cleared state.
export function clearSourceHighlight<Model extends SourceHighlightState>(model: Model): Model {
  return Object.assign({}, withoutSourceHighlight(model), {
    sourceHighlightLoading: false,
    sourceHighlightRequestId: model.sourceHighlightRequestId + 1,
  });
}

function withoutSourceHighlight<Model extends SourceHighlightState>(model: Model): Model {
  return Object.assign({}, model, { sourceHighlight: undefined, sourceHighlightCoverage: undefined });
}
