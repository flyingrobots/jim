import type { Cmd } from '@flyingrobots/bijou-tui';
import { joinLines } from './editor-lines.js';
import type { SourceHighlightInput, SourceHighlightReading, SourceHighlighter } from '../ports/source-highlighter.js';

export const SOURCE_HIGHLIGHT_MESSAGE = 'source-highlight';

const HEAD_ID_SEPARATOR = '#';

export interface SourceHighlightMsg {
  readonly type: typeof SOURCE_HIGHLIGHT_MESSAGE;
  readonly requestId: number;
  readonly info: SourceHighlightReading;
}

export interface SourceHighlightState {
  readonly sourceHighlight?: SourceHighlightReading;
  readonly sourceHighlightLoading: boolean;
  /** The newest viewport asked for. Only its result is published. */
  readonly sourceHighlightRequestId: number;
  /** The request the provider is working on. Newer viewports wait until it settles. */
  readonly sourceHighlightInFlightId?: number;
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

  const requestId = model.sourceHighlightRequestId + 1;
  const wanted = wantSourceHighlight(model, requestId);
  if (model.sourceHighlightInFlightId != null) {
    return [wanted, []];
  }
  return [
    Object.assign({}, wanted, { sourceHighlightInFlightId: requestId }),
    [requestSourceHighlightCmd(requestId, editor, viewport, highlighter, mapMessage)],
  ];
}

export function reduceSourceHighlightMsg<Model extends SourceHighlightState>(model: Model, msg: SourceHighlightMsg): Model {
  if (msg.requestId !== model.sourceHighlightInFlightId) {
    return model;
  }
  const settled = { sourceHighlightInFlightId: undefined };
  return msg.requestId === model.sourceHighlightRequestId
    ? Object.assign({}, model, settled, { sourceHighlight: msg.info, sourceHighlightLoading: false })
    : Object.assign({}, model, settled);
}

export function shouldRefreshSourceHighlight(previous: SourceHighlightEditor, next: SourceHighlightEditor): boolean {
  return previous.path !== next.path
    || previous.lines !== next.lines
    || previous.scrollRow !== next.scrollRow;
}

function requestSourceHighlightCmd<M>(
  requestId: number,
  editor: SourceHighlightEditor,
  viewport: SourceHighlightViewport,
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
          startLine: highlightStartLine(editor),
          lineCount: viewport.height,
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

function highlightStartLine(editor: SourceHighlightEditor): number {
  const projectionStartLine = editor.projectionStartLine;
  if (projectionStartLine == null || editor.projection == null) {
    return editor.scrollRow;
  }
  const projectionEndLine = projectionStartLine + editor.projection.text.split('\n').length - 1;
  return Math.max(projectionStartLine, Math.min(editor.scrollRow, projectionEndLine));
}

// Advancing the request ID keeps a result still in flight from being published over the cleared state.
function clearSourceHighlight<Model extends SourceHighlightState>(model: Model): Model {
  return Object.assign({}, model, {
    sourceHighlight: undefined,
    sourceHighlightLoading: false,
    sourceHighlightRequestId: model.sourceHighlightRequestId + 1,
  });
}

function wantSourceHighlight<Model extends SourceHighlightState>(model: Model, requestId: number): Model {
  return Object.assign({}, model, {
    sourceHighlight: undefined,
    sourceHighlightLoading: true,
    sourceHighlightRequestId: requestId,
  });
}
