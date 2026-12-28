import type { WebFileSystemBundle, WebImport } from '../adapters/web/web-filesystem.js';
import type { WorkspaceModel } from '../app/workspace/model.js';
import type { WorkspaceRuntimeDependencies, WorkspaceRuntimeResult } from '../app/workspace/workspace-runtime-dependencies.js';
import { EditorModes } from '../app/workspace/editor/mode.js';
import { beginEditorProjectionRefresh } from '../app/workspace/editor-session.js';
import { synchronizeFileExplorerPreview } from '../app/workspace/file-explorer-preview.js';
import { includeNewFile } from '../app/workspace/file-tree-expansion.js';
import {
  type WorkspaceBufferRecord,
  clearActiveWorkspaceBuffer,
  findWorkspaceBufferRecordByPath,
  syncActiveWorkspaceBufferRecord,
} from '../app/workspace/workspace-buffer-registry.js';
import {
  hasPendingProductionTextProposal, obstructedWorkspaceTextAuthority, WorkspaceTextAuthorityKinds,
} from '../app/workspace/workspace-text-authority.js';
import { openWorkspaceText } from '../app/workspace/workspace-text-commands.js';
import { WorkspaceTextResultKinds, type WorkspaceTextOpenedResult } from '../app/workspace/workspace-text-results.js';
import { openedTextModel } from '../app/workspace/workspace-text-runtime-state.js';

const Status = Object.freeze({
  Applied: 'applied', Conflict: 'conflict', Refused: 'refused', Busy: 'busy', Stopped: 'stopped', Unobserved: 'unobserved',
} as const);

export type BrowserRefreshResult = typeof Status[keyof typeof Status];
export type BrowserRefreshFile = (
  path: string, content: string, options?: { readonly readOnly?: boolean },
) => Promise<BrowserRefreshResult>;

interface BrowserDriver {
  current(): WorkspaceModel;
  stopped(): boolean;
  apply(next: WorkspaceRuntimeResult): void;
}

export interface RefreshDependencies {
  readonly fsBundle: WebFileSystemBundle;
  readonly deps: WorkspaceRuntimeDependencies;
}

function isActive({ textAuthority }: WorkspaceModel, path: string) {
  return textAuthority.kind !== WorkspaceTextAuthorityKinds.None && textAuthority.filePath === path;
}

function conflicts(record?: WorkspaceBufferRecord) {
  if (!record) return false;
  const target = record.textAuthority;
  return target.dirty || record.editorProjection.dirty || target.unobservedTextBasis != null || hasPendingProductionTextProposal(target);
}

function inputInProgress(record?: WorkspaceBufferRecord) {
  const editor = record?.editorProjection;
  return editor?.mode === EditorModes.Insert || editor?.pendingNormal != null || Boolean(editor?.pendingVimKeys?.length);
}

function reproject(deps: WorkspaceRuntimeDependencies, [model, commands]: WorkspaceRuntimeResult, path: string) {
  const next = model.fileExplorerPreview?.entry.path === path ? { ...model, fileExplorerPreview: undefined } : model;
  return synchronizeFileExplorerPreview([next, commands], deps.filePreviewSource, deps.previewHighlighter);
}

// An identical import can change permissions, but must not reset the cursor, registers or viewport.
function sameHeadProjection(model: WorkspaceModel, result: WorkspaceTextOpenedResult): WorkspaceModel | undefined {
  const record = model.buffers[result.bufferId];
  if (!record || record.pathBinding !== result.filePath) return;
  if (record.textAuthority.cache?.textBasis.basisHeadId !== result.importHeadId ||
      result.cache.textBasis.basisHeadId !== result.importHeadId) return;
  const { readOnly } = result;
  if (record.textAuthority.readOnly === readOnly) return model;
  const textAuthority = { ...record.textAuthority, readOnly };
  const editor = { ...record.editorProjection, readOnly };
  const updated = { ...record, textAuthority, editorProjection: editor };
  const buffers = { ...model.buffers, [record.bufferId]: updated };
  return isActive(model, result.filePath) ? { ...model, buffers, textAuthority, editor } : { ...model, buffers };
}

async function reconcile(
  { deps }: RefreshDependencies, driver: BrowserDriver, current: () => WorkspaceModel, path: string,
): Promise<BrowserRefreshResult> {
  const result = await openWorkspaceText({
    filePath: path, requestId: driver.current().textRequestId + 1, atMs: deps.nowMs(),
    productionTextSession: deps.productionTextSession, editorFile: deps.editorFile,
  });
  const model = current();
  const active = isActive(model, path);
  const requestId = model.textRequestId + 1;
  const cleared = clearActiveWorkspaceBuffer({
    ...model, textRequestId: requestId,
    sourceHighlightRequestId: model.sourceHighlightRequestId + 1, graftRequestId: model.graftRequestId + 1,
  });
  if (result.kind === WorkspaceTextResultKinds.Obstructed) {
    const buffers = Object.fromEntries(Object.entries(model.buffers).filter(([, record]) => record.pathBinding !== path));
    const textAuthority = obstructedWorkspaceTextAuthority(model.textRuntimeProfile, path, requestId, result.issue);
    driver.apply(reproject(deps, [active ? { ...cleared, buffers, textAuthority } : { ...model, buffers }, []], path));
    return Status.Unobserved;
  }
  const preserved = sameHeadProjection(model, result);
  if (preserved) {
    driver.apply([preserved, []]);
    return Status.Applied;
  }
  const refreshed = syncActiveWorkspaceBufferRecord(openedTextModel(cleared, result));
  const visible = { ...refreshed, focusPane: model.focusPane, fileSearchEditing: model.fileSearchEditing };
  driver.apply(reproject(deps, active
    ? beginEditorProjectionRefresh(visible, { refreshGraft: visible.graftDrawerOpen }, deps)
    : [{ ...model, buffers: refreshed.buffers }, []], path));
  return Status.Applied;
}

function validImport({ path, content, readOnly }: WebImport) {
  return typeof path === 'string' && typeof content === 'string' && (readOnly === undefined || typeof readOnly === 'boolean');
}

async function refresh(
  sources: RefreshDependencies, driver: BrowserDriver, request: WebImport,
): Promise<BrowserRefreshResult> {
  const { path } = request;
  const model = syncActiveWorkspaceBufferRecord(driver.current());
  const authority = model.textAuthority;
  if (authority.kind === WorkspaceTextAuthorityKinds.PendingOpen) return Status.Busy;
  const record = findWorkspaceBufferRecordByPath(model, path);
  if (conflicts(record)) return Status.Conflict;
  // Reopening resets the editor to normal mode. A held insert key could then become a deletion.
  if (inputInProgress(record)) return Status.Busy;
  const expectedHeadId = record?.textAuthority.cache?.textBasis?.basisHeadId;
  const { fsBundle } = sources;
  const exists = fsBundle.hasFile(path);
  const admitted = await fsBundle.importFile({ ...request, expectedHeadId });
  if (!admitted) return Status.Refused;
  // A driver can settle an unrelated edit during either the import or the subsequent read.
  const current = () => {
    const latest = syncActiveWorkspaceBufferRecord(driver.current());
    return exists ? latest : includeNewFile(latest, path, fsBundle.fileSystem);
  };
  const next = current();
  if (findWorkspaceBufferRecordByPath(next, path) || isActive(next, path)) return reconcile(sources, driver, current, path);
  driver.apply(reproject(sources.deps, [next, []], path));
  return Status.Applied;
}

/** Hold input until the editor can propose against the new Echo basis. */
export function createBrowserRefresh(sources: RefreshDependencies, driver: BrowserDriver) {
  const held: Array<() => void> = [];
  let pending = 0;
  let tail = Promise.resolve();
  const refreshFile: BrowserRefreshFile = (path, content, options) => {
    const request = { path, content, readOnly: options?.readOnly };
    if (!validImport(request)) return Promise.resolve(Status.Refused);
    pending++;
    const run = tail.then(() => driver.stopped() ? Status.Stopped : refresh(sources, driver, request));
    tail = run.then(() => undefined, () => undefined);
    return run.finally(() => {
      if (--pending === 0) {
        for (const replay of held.splice(0)) replay();
      }
    });
  };
  return {
    refreshFile,
    defer(replay: () => void) {
      if (pending === 0) return false;
      held.push(replay);
      return true;
    },
  };
}
