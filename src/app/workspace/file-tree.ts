import type { Cmd, KeyMsg } from '@flyingrobots/bijou-tui';
import {
  DIRECTORY_ACTION_OPEN,
  DIRECTORY_ACTION_REFRESH,
  FileEntryKinds,
  type DirectoryAction,
  type FileSystemPort,
} from '../../ports/file-system.js';
import type { EditorFilePort } from '../../ports/editor-file.js';
import type { GraftSessionPort } from '../../ports/graft-session.js';
import type { SourceHighlighter } from '../../ports/source-highlighter.js';
import { directoryChangeFailure } from './directory-change-failure.js';
import { updateInlineDirectoryKey } from './file-tree-expansion.js';
import { withFocusPane } from './focus.js';
import { beginGraftRefresh, isWorkspaceMarkdownFile } from './editor-session.js';
import { ViewModes } from './view-mode.js';
import { FocusPanes } from '../../ui/panel-focus.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceMsg } from './msg.js';
import type { ProductionTextSession } from './production-text-session.js';
import { createWorkspaceTextOpenCmd, defaultWorkspaceTextAperture } from './workspace-text-commands.js';
import { pendingWorkspaceTextOpen, hasPendingProductionTextProposal } from './workspace-text-authority.js';
import { EMPTY_FILE_SEARCH, fileSearchState, fileSearchWithInput, moveFileSearchSelection, selectedFileSearchEntry } from './file-search.js';
import {
  WorkspaceKeys,
  isWorkspaceBackKey,
  isWorkspaceDownKey,
  isWorkspaceOpenKey,
  isWorkspaceRefreshKey,
  isWorkspaceUpKey,
} from './workspace-key.js';
import {
  activateWorkspaceBufferRecord,
  clearActiveWorkspaceBuffer,
  findWorkspaceBufferRecordByPath,
  syncActiveWorkspaceBufferRecord,
} from './workspace-buffer-registry.js';

export const FILE_TREE_META_MIN = 0;
const FILE_TREE_FORWARD_STEP = 1;
const FILE_TREE_BACKWARD_STEP = -1;

export interface UpdateTreeFromKeyDeps {
  readonly fileSystem: FileSystemPort;
  readonly editorFile: EditorFilePort;
  readonly sourceHighlighter: SourceHighlighter;
  readonly graftSession: GraftSessionPort;
  readonly productionTextSession: ProductionTextSession;
}

export function updateTreeFromKey(
  msg: KeyMsg,
  model: WorkspaceModel,
  nowMs: () => number,
  deps: UpdateTreeFromKeyDeps,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const modified = updateModifiedTreeKey(msg, model, nowMs, deps.fileSystem);
  if (modified != null) return modified;
  const navigation = updateTreeNavigationFromKey(msg, model);
  if (navigation != null) {
    return [navigation, []];
  }

  const inline = updateInlineDirectoryKey(msg, model, { fileSystem: deps.fileSystem, nowMs });
  if (inline != null) return inline;
  if (isWorkspaceRefreshKey(msg)) {
    return changeDirectory(model, model.cwd, DIRECTORY_ACTION_REFRESH, nowMs, deps.fileSystem);
  }
  if (isWorkspaceBackKey(msg)) {
    return openParentDirectory(model, nowMs, deps.fileSystem);
  }
  return isWorkspaceOpenKey(msg)
    ? openSelectedTreeEntry(model, nowMs, deps)
    : [model, []];
}

function updateModifiedTreeKey(
  msg: KeyMsg,
  model: WorkspaceModel,
  nowMs: () => number,
  fileSystem: FileSystemPort,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] | undefined {
  if (msg.alt && msg.key === WorkspaceKeys.ArrowUp) {
    return openParentDirectory(model, nowMs, fileSystem);
  }
  if (msg.ctrl || msg.alt) {
    return msg.ctrl && msg.key === WorkspaceKeys.R
      ? changeDirectory(model, model.cwd, DIRECTORY_ACTION_REFRESH, nowMs, fileSystem)
      : [model, []];
  }
  return undefined;
}

function updateTreeNavigationFromKey(msg: KeyMsg, model: WorkspaceModel): WorkspaceModel | undefined {
  if (isWorkspaceDownKey(msg)) {
    return moveFileSearchSelection(model, FILE_TREE_FORWARD_STEP);
  }
  if (isWorkspaceUpKey(msg)) {
    return moveFileSearchSelection(model, FILE_TREE_BACKWARD_STEP);
  }
  return undefined;
}

function openParentDirectory(
  model: WorkspaceModel,
  nowMs: () => number,
  fileSystem: FileSystemPort,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const parent = fileSystem.dirname(model.cwd);
  return parent === model.cwd
    ? [model, []]
    : changeDirectory(model, parent, DIRECTORY_ACTION_OPEN, nowMs, fileSystem);
}

function openSelectedTreeEntry(
  model: WorkspaceModel,
  nowMs: () => number,
  deps: UpdateTreeFromKeyDeps,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const entry = selectedFileSearchEntry(model);
  if (entry == null) {
    return [model, []];
  }
  return openWorkspaceFileEntry(model, entry, nowMs, deps);
}

export function openWorkspaceFileEntry(
  model: WorkspaceModel,
  entry: NonNullable<WorkspaceModel['entries'][number]>,
  nowMs: () => number,
  deps: UpdateTreeFromKeyDeps,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  if (entry.kind === FileEntryKinds.Directory || entry.kind === FileEntryKinds.Parent) {
    return changeDirectory(model, entry.path, DIRECTORY_ACTION_OPEN, nowMs, deps.fileSystem);
  }
  return openEditorEntry(model, entry.path, nowMs, deps);
}

function openEditorEntry(
  model: WorkspaceModel,
  path: string,
  nowMs: () => number,
  deps: UpdateTreeFromKeyDeps,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  // Edit results settle against the active authority. Keep it active until
  // Echo replies, including when the selected destination is already cached.
  if (hasPendingProductionTextProposal(model.textAuthority)) {
    return [model, []];
  }
  const atMs = nowMs();
  const withCurrentBuffer = syncActiveWorkspaceBufferRecord(model);
  const existingBuffer = findWorkspaceBufferRecordByPath(withCurrentBuffer, path);
  if (existingBuffer != null) {
    const activated = activateWorkspaceBufferRecord(withCurrentBuffer, existingBuffer, atMs);
    // A buffer opened while the Graft drawer was closed has no Graft data yet.
    return activated.graftDrawerOpen ? beginGraftRefresh(activated, { force: false }, deps.graftSession) : [activated, []];
  }
  const requestId = model.textRequestId + 1;
  return [withFocusPane({
    ...clearActiveWorkspaceBuffer(withCurrentBuffer),
    textRequestId: requestId,
    textAuthority: pendingWorkspaceTextOpen(model.textRuntimeProfile, path, requestId, atMs),
    viewMode: ViewModes.Source,
  }, FocusPanes.Editor), [
    createWorkspaceTextOpenCmd({
      requestId,
      filePath: path,
      editorFile: deps.editorFile,
      productionTextSession: deps.productionTextSession,
      atMs,
      aperture: defaultWorkspaceTextAperture(),
    }),
  ]];
}

function openDirectory(
  model: WorkspaceModel,
  cwd: string,
  fileSystem: FileSystemPort,
): WorkspaceModel {
  return fileSearchWithInput({
    ...model,
    cwd,
    entries: fileSystem.loadEntries(cwd),
    fileTree: undefined,
    fileHoveredIndex: undefined,
    selectedIndex: 0,
  }, cwd === model.cwd ? fileSearchState(model) : EMPTY_FILE_SEARCH);
}

function changeDirectory(
  model: WorkspaceModel,
  cwd: string,
  action: DirectoryAction,
  nowMs: () => number,
  fileSystem: FileSystemPort,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  try {
    return [openDirectory(model, cwd, fileSystem), []];
  } catch (cause) {
    return directoryChangeFailure(model, cwd, action, cause instanceof Error ? cause : String(cause), { fileSystem, nowMs });
  }
}

export function settingsRows(model: WorkspaceModel) {
  return [
    FILE_TREE_META_MIN,
    model.entries.length,
    isWorkspaceMarkdownFile(model.cwd),
  ];
}
