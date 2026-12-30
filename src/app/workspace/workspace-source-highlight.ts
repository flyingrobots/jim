import type { Cmd } from '@flyingrobots/bijou-tui';
import type { SourceHighlighter } from '../../ports/source-highlighter.js';
import {
  beginSourceHighlightRefresh,
  clearSourceHighlight,
  needsSourceHighlight,
  shouldRefreshSourceHighlight,
  type SourceHighlightEditor,
  type SourceHighlightViewport,
} from '../source-highlight-session.js';
import type { WorkspaceModel } from './model.js';
import { workspaceSourceHighlightMessage, type WorkspaceMsg } from './msg.js';
import { ViewModes } from './view-mode.js';
import { editorViewport } from './viewport.js';
import { workspaceTextProjectionMatchesLines } from './workspace-text-observed-reading.js';

export { shouldRefreshSourceHighlight };

export function beginWorkspaceSourceHighlightRefresh(
  model: WorkspaceModel,
  viewport: SourceHighlightViewport,
  highlighter: SourceHighlighter,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  if (model.viewMode !== ViewModes.Source) return [clearSourceHighlight(model), []];
  const shown = readBackEditor(model);
  return shown != null && !needsSourceHighlight(model, shown, viewport, highlighter.marginRows)
    ? [model, []]
    : beginSourceHighlightRefresh(model, sourceHighlightEditor(model), viewport, highlighter, workspaceSourceHighlightMessage);
}

/** Runs after every update, so nothing that moves or reveals the source has to request highlighting itself. */
export function ensureWorkspaceSourceHighlight(
  model: WorkspaceModel,
  highlighter: SourceHighlighter,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const viewport = editorViewport(model);
  const shown = model.viewMode === ViewModes.Source ? readBackEditor(model) : undefined;
  // Comparing coverage is cheap. The whole text is checked only when a request is due.
  return shown != null
    && needsSourceHighlight(model, shown, viewport, highlighter.marginRows)
    && sourceHighlightEditor(model)?.projection != null
    ? beginWorkspaceSourceHighlightRefresh(model, viewport, highlighter)
    : [model, []];
}

/** The editor with the text window last read back, unless an admitted edit has made that window old. */
function readBackEditor({ editor, textAuthority }: WorkspaceModel): SourceHighlightEditor | undefined {
  if (editor == null || !('bufferId' in textAuthority)) return undefined;
  const projection = textAuthority.cache?.projection;
  const latestHeadId = textAuthority.lastCausalTransition?.nextHeadId;
  return projection == null || (latestHeadId != null && projection.basisHeadId !== latestHeadId)
    ? undefined
    : { ...editor, projection };
}

function sourceHighlightEditor(model: WorkspaceModel): SourceHighlightEditor | undefined {
  const editor = model.editor;
  if (editor == null || !('bufferId' in model.textAuthority)) {
    return editor;
  }
  const cache = model.textAuthority.cache;
  const latestHeadId = model.textAuthority.lastCausalTransition?.nextHeadId;
  if (cache?.projection == null
    || cache.bufferId !== model.textAuthority.bufferId
    || (latestHeadId != null && cache.projection.basisHeadId !== latestHeadId)
    || !workspaceTextProjectionMatchesLines(cache.projection, cache.lines)) {
    return { ...editor, requiresProjection: true };
  }
  return {
    ...editor,
    requiresProjection: true,
    projection: cache.projection,
    projectionStartLine: cache.startLine,
  };
}
