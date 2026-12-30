import { joinLines } from '../editor-lines.js';
import { editorViewport, type WorkspaceViewport } from './viewport.js';
import type { Cmd } from '@flyingrobots/bijou-tui';
import type { WorkspaceModel } from './model.js';
import { WorkspaceMessageTypes, type WorkspaceMsg } from './msg.js';
import type { EditorFilePort } from '../../ports/editor-file.js';
import { GraftProjectionSources, type GraftFileRequest, type GraftSessionPort } from '../../ports/graft-session.js';
import type { SourceHighlighter } from '../../ports/source-highlighter.js';
import { isMarkdownFile } from './file-types.js';
import { ViewModes } from './view-mode.js';
import {
  ensureEditorVisible,
  scrollPreview,
  normalizeEditor,
  updateInsertMode,
  updateNormalMode,
} from './editor-editing.js';
import { reduceSourceHighlightMsg, type SourceHighlightMsg } from '../source-highlight-session.js';
import { forgetHiddenBufferHighlights } from './workspace-buffer-registry.js';
import { beginWorkspaceSourceHighlightRefresh } from './workspace-source-highlight.js';

export interface EditorSessionPorts {
  readonly editorFile: EditorFilePort;
  readonly sourceHighlighter: SourceHighlighter;
  readonly graftSession: GraftSessionPort;
}

export interface EditorProjectionRefreshOptions {
  readonly refreshGraft: boolean;
}

export interface GraftRefreshOptions {
  readonly force: boolean;
}

export function isWorkspaceMarkdownFile(path: string): boolean {
  return isMarkdownFile(path);
}

export function toggleMarkdownPreview(
  model: WorkspaceModel,
  sourceHighlighter: SourceHighlighter,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  if (model.editor == null || !isWorkspaceMarkdownFile(model.editor.path)) {
    return [model, []];
  }

  const next: WorkspaceModel = {
    ...model,
    editor: normalizeEditor(model.editor),
    viewMode: model.viewMode === ViewModes.Source ? ViewModes.Preview : ViewModes.Source,
  };

  if (next.viewMode === ViewModes.Source) {
    return beginWorkspaceSourceHighlightRefresh(next, editorViewport(next), sourceHighlighter);
  }

  return [next, []];
}

export function beginEditorProjectionRefresh(
  model: WorkspaceModel,
  options: EditorProjectionRefreshOptions,
  ports: EditorSessionPorts,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const [withGraft, graftCmds] = options.refreshGraft
    ? beginGraftRefresh(model, { force: true }, ports.graftSession)
    : [withoutGraftInfo(model), []];
  const [withHighlight, highlightCmds] = beginWorkspaceSourceHighlightRefresh(
    withGraft, editorViewport(withGraft), ports.sourceHighlighter,
  );
  return [withHighlight, [...graftCmds, ...highlightCmds]];
}

/** Requests what an already open buffer lacks: its highlight, and its Graft data while the drawer is open. */
export function beginMissingProjectionRefresh(
  model: WorkspaceModel,
  ports: EditorSessionPorts,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const [withGraft, graftCmds] = model.graftDrawerOpen
    ? beginGraftRefresh(model, { force: false }, ports.graftSession)
    : [model, []];
  const [withHighlight, highlightCmds] = withGraft.sourceHighlight == null
    ? beginEditorSourceHighlightRefresh(withGraft, ports)
    : [withGraft, []];
  return [withHighlight, [...graftCmds, ...highlightCmds]];
}

// Advancing the request ID keeps a read still running for the previous file from describing this one.
function withoutGraftInfo(model: WorkspaceModel): WorkspaceModel {
  return { ...clearedGraftRefreshModel(model), graftRequestId: model.graftRequestId + 1 };
}

export function beginEditorSourceHighlightRefresh(
  model: WorkspaceModel,
  ports: Pick<EditorSessionPorts, 'sourceHighlighter'>,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  return beginWorkspaceSourceHighlightRefresh(model, editorViewport(model), ports.sourceHighlighter);
}

// A result for a superseded viewport leaves the editor without a highlight, so the viewport shown now is requested.
export function settleEditorSourceHighlight(
  model: WorkspaceModel,
  msg: SourceHighlightMsg,
  ports: Pick<EditorSessionPorts, 'sourceHighlighter'>,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const settled = reduceSourceHighlightMsg(model, msg);
  // Leaving the preview requests the source again, so nothing is needed while it is hidden.
  if (settled !== model && settled.viewMode !== ViewModes.Source) {
    return [{ ...settled, sourceHighlightLoading: false }, []];
  }
  return settled === model || settled.sourceHighlight != null
    ? [settled, []]
    : beginEditorSourceHighlightRefresh(settled, ports);
}

// A resize that brings no new source row on screen keeps the highlights.
export function beginResizedEditorSourceHighlightRefresh(
  before: WorkspaceModel,
  resized: WorkspaceModel,
  ports: Pick<EditorSessionPorts, 'sourceHighlighter'>,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const next = editorViewport(resized).height > editorViewport(before).height ? forgetHiddenBufferHighlights(resized) : resized;
  return resizeRevealsSourceRows(before, next)
    ? beginEditorSourceHighlightRefresh(next, ports)
    : [next, []];
}

function resizeRevealsSourceRows(before: WorkspaceModel, resized: WorkspaceModel): boolean {
  if (before.editor == null || resized.editor == null || resized.viewMode !== ViewModes.Source) {
    return false;
  }
  return resized.editor.scrollRow < before.editor.scrollRow
    || visibleSourceEndRow(resized) > visibleSourceEndRow(before);
}

function visibleSourceEndRow(model: WorkspaceModel): number {
  return model.editor == null ? 0 : Math.min(model.editor.scrollRow + editorViewport(model).height, model.editor.lines.length);
}

export function beginGraftRefresh(
  model: WorkspaceModel,
  options: GraftRefreshOptions,
  graftSession: GraftSessionPort,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  if (model.editor == null) {
    return [clearedGraftRefreshModel(model), []];
  }

  if (shouldReuseGraftInfo(model, options)) {
    return [model, []];
  }

  const requestId = model.graftRequestId + 1;
  const sameFile = model.graftInfo?.path === model.editor.path;

  return [
    {
      ...model,
      graftLoading: true,
      graftRequestId: requestId,
      graftInfo: sameFile ? model.graftInfo : undefined,
      graftSelectedIndex: sameFile ? model.graftSelectedIndex : 0,
      expandedProjectionLaneIndex: sameFile ? model.expandedProjectionLaneIndex : undefined,
    },
    [requestGraftInfoCmd(requestId, {
      workspaceRoot: model.workspaceRoot,
      filePath: model.editor.path,
      dirty: model.editor.dirty,
      sourceText: joinLines(model.editor.lines),
    }, graftSession)],
  ];
}

function clearedGraftRefreshModel(model: WorkspaceModel): WorkspaceModel {
  return {
    ...model,
    graftInfo: undefined,
    graftLoading: false,
    graftSelectedIndex: 0,
    expandedProjectionLaneIndex: undefined,
  };
}

function shouldReuseGraftInfo(model: WorkspaceModel, options: GraftRefreshOptions): boolean {
  return !options.force
    && model.editor != null
    && model.graftInfo?.path === model.editor.path
    && model.graftInfo.dirty === model.editor.dirty
    && model.graftInfo.projectionSource !== GraftProjectionSources.LiveBuffer;
}

function requestGraftInfoCmd(
  requestId: number,
  request: GraftFileRequest,
  graftSession: GraftSessionPort,
): Cmd<WorkspaceMsg> {
  return async () => {
    try {
      return {
        type: WorkspaceMessageTypes.GraftInfo,
        requestId,
        info: await graftSession.loadGraftInfo(request),
      };
    } catch (cause) {
      return {
        type: WorkspaceMessageTypes.GraftInfo,
        requestId,
        info: graftSession.failedGraftInfo({
          ...request,
          message: cause instanceof Error ? cause.message : String(cause),
        }),
      };
    }
  };
}

export function editorViewportHeight(model: WorkspaceModel): WorkspaceViewport {
  return editorViewport(model);
}

export {
  ensureEditorVisible,
  normalizeEditor,
  updateInsertMode,
  updateNormalMode,
  scrollPreview,
  editorViewport,
};
