import { pushRuntimeIssueToast } from '../../ui/feedback.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceMessageTypes, WorkspaceMsg } from './msg.js';
import type { WorkspaceRuntimeDependencies, WorkspaceRuntimeResult } from './workspace-runtime-dependencies.js';
import {
  WorkspaceTextIntentStatuses,
  workspaceTextAuthorityWithExport,
  type WorkspaceTextAuthorityOpened,
} from './workspace-text-authority.js';
import { createWorkspaceTextCheckpointCmd } from './workspace-text-commands.js';
import { workspaceModelWithTextAuthorityEditor } from './workspace-text-reading-cache.js';
import { textExportResultTargetsAuthority } from './workspace-text-result-guards.js';
import { WorkspaceTextResultKinds, type WorkspaceTextExportedResult } from './workspace-text-results.js';

type ExportMessage = Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextExportResult }>;

export function applyTextExportResult(
  deps: WorkspaceRuntimeDependencies,
  msg: ExportMessage,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  const { requestId, result } = msg;
  if (requestId > model.textRequestId) return [model, []];
  const authority = model.textAuthority;
  if (!textExportResultTargetsAuthority(authority, result)) {
    return [settleInactiveExport(model, msg), []];
  }
  if (!advancesDestination(authority, requestId)) return [model, []];
  if (result.kind === WorkspaceTextResultKinds.Obstructed) {
    if (requestId !== model.textRequestId) return [model, []];
    const obstructed = { ...model, quitAfterSaveRequestId: undefined };
    return pushRuntimeIssueToast(obstructed, result.issue, deps.createNotificationTickCmd);
  }
  if (requestId < model.textRequestId) {
    const textAuthority = lateExportAuthority(authority, result, requestId);
    return [{
      ...clearMatchingQuit(model, requestId), textAuthority,
      editor: model.editor && { ...model.editor, dirty: textAuthority.dirty },
    }, []];
  }
  return settleCurrentExport(deps, model, authority, result, requestId);
}

function advancesDestination(authority: WorkspaceTextAuthorityOpened, requestId: number): boolean {
  return authority.lastHostRequestId == null || requestId > authority.lastHostRequestId;
}

function clearMatchingQuit(model: WorkspaceModel, requestId: number): WorkspaceModel {
  return model.quitAfterSaveRequestId === requestId ? { ...model, quitAfterSaveRequestId: undefined } : model;
}

function settleInactiveExport(model: WorkspaceModel, { requestId, result }: ExportMessage): WorkspaceModel {
  if (result.kind !== WorkspaceTextResultKinds.Exported) return model;
  const record = model.buffers?.[result.bufferId];
  if (record == null || record.pathBinding !== result.filePath
    || !textExportResultTargetsAuthority(record.textAuthority, result)
    || !advancesDestination(record.textAuthority, requestId)) return model;
  const textAuthority = lateExportAuthority(record.textAuthority, result, requestId);
  const settled = {
    ...record, textAuthority,
    editorProjection: { ...record.editorProjection, dirty: textAuthority.dirty },
    materializationState: textAuthority.materialization,
  };
  return {
    ...clearMatchingQuit(model, requestId),
    buffers: { ...model.buffers, [record.bufferId]: settled },
  };
}

function exportedAuthority(current: WorkspaceTextAuthorityOpened, result: WorkspaceTextExportedResult, requestId: number) {
  return workspaceTextAuthorityWithExport(
    { ...current, lastHostRequestId: requestId }, result.readingId, result.basisHeadId, result.hostFingerprint,
  );
}

/** Only the file basis advanced. Keep later editor state and pending intent intact. */
function lateExportAuthority(
  current: WorkspaceTextAuthorityOpened,
  result: WorkspaceTextExportedResult,
  requestId: number,
): WorkspaceTextAuthorityOpened {
  const saved = exportedAuthority(current, result, requestId);
  const { dirty, durability, hostBasis, hostFingerprint, lastExportReadingId, lastHostRequestId } = saved;
  const pending = current.pendingIntentStatus != null && current.pendingIntentStatus !== WorkspaceTextIntentStatuses.Admitted;
  const materialization = dirty || pending ? current.materialization : saved.materialization;
  return { ...current, dirty, durability, hostBasis, hostFingerprint, lastExportReadingId, lastHostRequestId, materialization };
}

function settleCurrentExport(
  deps: WorkspaceRuntimeDependencies,
  model: WorkspaceModel,
  authority: WorkspaceTextAuthorityOpened,
  result: WorkspaceTextExportedResult,
  requestId: number,
): WorkspaceRuntimeResult {
  const textAuthority = exportedAuthority(authority, result, requestId);
  const exported = workspaceModelWithTextAuthorityEditor({
    ...model, quitAfterSaveRequestId: undefined,
    quitConfirmOpen: model.quitConfirmOpen || model.quitAfterSaveRequestId === requestId,
  }, textAuthority);
  const checkpoint = createWorkspaceTextCheckpointCmd({
    requestId,
    filePath: result.filePath,
    bufferId: result.bufferId,
    basisHeadId: result.basisHeadId,
    productionTextSession: deps.productionTextSession,
    atMs: deps.nowMs(),
  });
  return [exported, [checkpoint]];
}
