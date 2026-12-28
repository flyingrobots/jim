import type { PreviewHighlighter, SourceHighlightReading } from '../../ports/source-highlighter.js';
import { highlightFilePreview } from './file-preview-syntax.js';
import type { Cmd } from '@flyingrobots/bijou-tui';
import { FilePreviewKinds, FILE_PREVIEW_MAX_LINES, type FilePreviewSource, type FilePreviewResult } from '../../ports/file-preview.js';
import { FileEntryKinds, type FileEntry } from '../../ports/file-system.js';
import { fileExplorerHasFocus, selectedFileSearchEntry } from './file-search.js';
import { findWorkspaceBufferRecordByPath } from './workspace-buffer-registry.js';
import { hasPendingProductionTextProposal, isWorkspaceTextAuthorityOpened, type WorkspaceTextAuthorityOpened } from './workspace-text-authority.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';
import { WorkspaceMessageTypes, type WorkspaceMsg } from './msg.js';
import type { WorkspaceModel } from './model.js';
import type { EditorState } from './editor/model.js';

export interface FileExplorerPreview {
  readonly requestId: number;
  readonly entry: FileEntry;
  readonly result?: FilePreviewResult;
  readonly highlight?: SourceHighlightReading;
}

export interface FileExplorerPreviewMessage extends FileExplorerPreview {
  readonly result: FilePreviewResult;
}

type Result = [WorkspaceModel, Cmd<WorkspaceMsg>[]];
const FIRST_LINE = 0;
type LoadedFilePreview = Extract<FilePreviewResult, { readonly kind: typeof FilePreviewKinds.Loaded }>;

export function synchronizeFileExplorerPreview(result: Result, source: FilePreviewSource | undefined, highlighter?: PreviewHighlighter): Result {
  const [model, commands] = result;
  const entry = fileExplorerHasFocus(model) ? selectedFileSearchEntry(model) : undefined;
  if (entry?.kind !== FileEntryKinds.File) return clearFileExplorerPreview(result);
  const preview = nextPreview(model, entry);
  if (preview == null || (preview.result == null && source == null)) return result;
  const next = { ...model, fileExplorerPreviewRequestId: preview.requestId, fileExplorerPreview: preview };
  return [next, [...commands, ...previewLoadCommands(preview, source, highlighter)]];
}

function nextPreview(model: WorkspaceModel, entry: FileEntry): FileExplorerPreview | undefined {
  const sameEntry = model.fileExplorerPreview?.entry === entry;
  if (sameEntry && model.fileExplorerPreview?.result?.kind !== FilePreviewKinds.UnsavedBuffer) return undefined;
  const current = bufferPreview(model, entry.path);
  if (sameEntry && current?.kind !== FilePreviewKinds.Loaded) return undefined;
  const requestId = (model.fileExplorerPreviewRequestId ?? 0) + 1;
  return { requestId, entry, result: current };
}

export function applyFileExplorerPreview(model: WorkspaceModel, msg: FileExplorerPreviewMessage): WorkspaceModel {
  return model.fileExplorerPreview?.requestId === msg.requestId &&
    model.fileExplorerPreview.entry === msg.entry && fileExplorerHasFocus(model)
    ? { ...model, fileExplorerPreview: msg }
    : model;
}

function clearFileExplorerPreview(result: Result): Result {
  return result[0].fileExplorerPreview == null
    ? result
    : [{ ...result[0], fileExplorerPreview: undefined }, result[1]];
}

// Open buffers preview their current text-authority reading, not the editor
// projection, which can be a stale opening window. A reading that does not start
// at the first line cannot show the file's head: a clean buffer falls back to the
// saved file, while a modified buffer reports its unsaved state rather than
// silently previewing stale disk text.
function bufferPreview(model: WorkspaceModel, path: string): FilePreviewResult | undefined {
  const buffer = openedBuffer(model, path);
  if (buffer != null) return pendingProjectionPreview(buffer) ?? readingPreview(buffer.authority.cache) ?? unsavedBufferPreview(buffer);
  return model.editor?.path === path ? linesPreview(model.editor.lines, model.editor.lines.length) : undefined;
}

interface OpenedBuffer {
  readonly authority: WorkspaceTextAuthorityOpened;
  readonly projection?: EditorState;
}

function openedBuffer(model: WorkspaceModel, path: string): OpenedBuffer | undefined {
  if (isWorkspaceTextAuthorityOpened(model.textAuthority) && model.textAuthority.filePath === path) {
    return { authority: model.textAuthority, projection: model.editor?.path === path ? model.editor : undefined };
  }
  const record = findWorkspaceBufferRecordByPath(model, path);
  return record == null ? undefined : { authority: record.textAuthority, projection: record.editorProjection };
}

// An admitted edit retains its client sequence. Its head reading is safe once
// observed, provided there is no newer proposal or unadmitted projection.
function pendingProjectionPreview(buffer: OpenedBuffer): FilePreviewResult | undefined {
  const { authority } = buffer;
  const missingStatus = authority.pendingClientSeq != null && authority.pendingIntentStatus == null;
  const pendingEdit = missingStatus || hasPendingProductionTextProposal(authority) || authority.unobservedTextBasis != null;
  const unadmittedEdit = buffer.projection?.dirty === true && !authority.dirty;
  return pendingEdit || unadmittedEdit ? { kind: FilePreviewKinds.UnsavedBuffer } : undefined;
}

function unsavedBufferPreview(buffer: OpenedBuffer): FilePreviewResult | undefined {
  return buffer.authority.dirty || buffer.projection?.dirty === true ? { kind: FilePreviewKinds.UnsavedBuffer } : undefined;
}

function readingPreview(cache: WorkspaceTextReadingCache | undefined): FilePreviewResult | undefined {
  if (cache == null || cache.startLine !== FIRST_LINE) return undefined;
  const preview = linesPreview(cache.lines, cache.totalLineCount);
  return cache.truncated ? { ...preview, truncated: true } : preview;
}

function linesPreview(lines: readonly string[], totalLineCount: number): LoadedFilePreview {
  const shown = lines.slice(0, FILE_PREVIEW_MAX_LINES);
  return { kind: FilePreviewKinds.Loaded, lines: shown, truncated: totalLineCount > shown.length };
}

function loadPreviewCmd(preview: FileExplorerPreview, source: FilePreviewSource | undefined, highlighter?: PreviewHighlighter): Cmd<WorkspaceMsg> {
  return async () => {
    let result: FilePreviewResult;
    try { result = preview.result ?? source?.loadFilePreview(preview.entry.path) ?? { kind: FilePreviewKinds.Unavailable }; }
    catch { result = { kind: FilePreviewKinds.Unavailable }; }
    return { type: WorkspaceMessageTypes.FileExplorerPreviewResult, ...preview, result,
      highlight: await highlightFilePreview(preview.entry.path, result, highlighter) };
  };
}

function previewLoadCommands(preview: FileExplorerPreview, source: FilePreviewSource | undefined, highlighter?: PreviewHighlighter): Cmd<WorkspaceMsg>[] {
  return preview.result != null && highlighter == null ? [] : [loadPreviewCmd(preview, source, highlighter)];
}
