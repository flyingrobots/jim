import { applyTextExportResult } from './workspace-text-export-settlement.js';
import type { EditorMode } from './editor/mode.js';
import type { Cmd, RuntimeIssue } from '@flyingrobots/bijou-tui';
import type { TextWindowBasis } from '../../ports/text-authority-evidence.js';
import { pushRuntimeIssueToast } from '../../ui/feedback.js';
import {
  beginEditorProjectionRefresh,
  beginEditorSourceHighlightRefresh,
  editorViewport,
  ensureEditorVisible,
} from './editor-session.js';
import type { WorkspaceModel } from './model.js';
import { WorkspaceMessageTypes, type WorkspaceMsg } from './msg.js';
import type { WorkspaceRuntimeDependencies } from './workspace-runtime-dependencies.js';
import { ViewModes } from './view-mode.js';
import {
  hasPendingProductionTextProposal,
  WorkspaceTextIntentStatuses,
  openedWorkspaceTextAuthority,
  obstructedWorkspaceTextAuthority,
  WorkspaceTextAuthorityKinds,
  WorkspaceTextHostBasisKinds,
  workspaceTextAuthorityWithCache,
  workspaceTextAuthorityWithBlockedIntent,
  workspaceTextAuthorityWithCheckpoint,
  workspaceTextAuthorityWithObstruction,
} from './workspace-text-authority.js';
import { admittedRecoveryMode, workspaceTextAuthorityWithUnobservedBasis } from './workspace-text-unobserved-basis.js';
import {
  WorkspaceTextResultKinds, type WorkspaceTextAppliedResult, type WorkspaceTextObstructedResult, type WorkspaceTextOpenedResult,
} from './workspace-text-results.js';
import {
  dependentEditBlockedIssue,
  shouldIgnoreTextEditObstruction,
  shouldRecordIntermediateTextEditResult,
  textCheckpointResultTargetsAuthority,
  textEditResultBlockedByEarlierObstruction,
  textEditResultTargetsAuthority,
  textReadResultTargetsAuthority,
} from './workspace-text-result-guards.js';
import {
  createWorkspaceTextRecoveryCmd,
  workspaceTextApertureFromEditor,
} from './workspace-text-commands.js';
import { canReadingReplaceWholeEditor, editorFromWorkspaceTextLines, workspaceModelWithTextAuthorityEditor } from './workspace-text-reading-cache.js';
import {
  receivedJeditCommandEventForRequest,
  workspaceTextAuthorityWithAppliedJeditCommandReceipt,
  workspaceTextAuthorityWithCurrentJeditCommandObservation,
} from './command-provenance.js';
export type WorkspaceRuntimeResult = [WorkspaceModel, Cmd<WorkspaceMsg>[]];
const FOCUS_PANE_EDITOR = 'editor';
export function applyWorkspaceTextMessage(
  deps: WorkspaceRuntimeDependencies,
  msg: WorkspaceMsg,
  model: WorkspaceModel,
): WorkspaceRuntimeResult | undefined {
  if (msg.type === WorkspaceMessageTypes.TextOpenResult) {
    return applyTextOpenResult(deps, msg, model);
  }
  if (msg.type === WorkspaceMessageTypes.TextEditResult) {
    return settleVimState(msg.requestId, applyTextEditResult(deps, msg, model));
  }
  if (msg.type === WorkspaceMessageTypes.TextCheckpointResult) {
    return applyTextCheckpointResult(deps, msg, model);
  }
  if (msg.type === WorkspaceMessageTypes.TextExportResult) {
    return applyTextExportResult(deps, msg, model);
  }
  return msg.type === WorkspaceMessageTypes.TextReadResult
    ? applyTextReadResult(deps, msg, model)
    : undefined;
}

function applyTextOpenResult(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextOpenResult }>,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  if (
    model.textAuthority.kind !== WorkspaceTextAuthorityKinds.PendingOpen
    || model.textAuthority.requestId !== msg.requestId
  ) {
    return [model, []];
  }
  if (msg.result.kind === WorkspaceTextResultKinds.Obstructed) {
    const obstructed = {
      ...model,
      textAuthority: obstructedTextAuthority(model, msg.result.filePath, msg.requestId, msg.result.issue),
    };
    return pushRuntimeIssueToast(obstructed, msg.result.issue, deps.createNotificationTickCmd);
  }
  return refreshAfterOpen(deps, openedTextModel(model, msg.result));
}

function obstructedTextAuthority(
  model: WorkspaceModel,
  filePath: string,
  requestId: number,
  issue: RuntimeIssue,
) {
  return obstructedWorkspaceTextAuthority(
    model.textRuntimeProfile,
    filePath,
    requestId,
    issue,
  );
}

export function openedTextModel(
  model: WorkspaceModel,
  result: WorkspaceTextOpenedResult,
): WorkspaceModel {
  const textAuthority = openedWorkspaceTextAuthority({
    profile: model.textRuntimeProfile,
    filePath: result.filePath,
    bufferId: result.bufferId,
    readOnly: result.readOnly,
    dirty: false,
    materialization: result.materialization,
    hostBasis: result.hostBasis,
    hostAbsenceBasisHeadId: result.hostBasis === WorkspaceTextHostBasisKinds.Missing
      ? result.importHeadId
      : undefined,
    hostFingerprint: result.hostFingerprint,
    importHeadId: result.importHeadId,
    cache: result.cache,
  });
  const editor = editorFromWorkspaceTextLines({
    filePath: result.filePath,
    readOnly: result.readOnly,
    dirty: textAuthority.dirty,
    lines: result.initialLines,
    existing: model.editor,
  });
  return {
    ...model,
    textAuthority: { ...textAuthority, lastHostRequestId: model.textRequestId },
    carriedRegisters: undefined,
    editor: { ...editor, ...model.carriedRegisters },
    viewMode: ViewModes.Source,
    focusPane: FOCUS_PANE_EDITOR,
    fileSearchEditing: false,
    graftInfo: undefined,
    graftLoading: false,
    graftSelectedIndex: 0,
  };
}

function settleVimState(requestId: number, result: WorkspaceRuntimeResult): WorkspaceRuntimeResult {
  const [model, commands] = result;
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || authority.pendingClientSeq !== requestId
    || !authority.pendingVimState || hasPendingProductionTextProposal(authority)) {
    return result;
  }
  const editor = model.editor && authority.pendingIntentStatus === WorkspaceTextIntentStatuses.Admitted
    ? { ...model.editor, ...authority.pendingVimState }
    : model.editor;
  return [{ ...model, editor, textAuthority: { ...authority, pendingVimState: undefined } }, commands];
}

function applyTextEditResult(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextEditResult }>,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened) {
    return [model, []];
  }
  if (!textEditResultTargetsAuthority(authority, msg.result)) {
    return [model, []];
  }
  if (msg.result.kind === WorkspaceTextResultKinds.Obstructed) {
    return shouldIgnoreTextEditObstruction(authority, msg.requestId, model.textRequestId)
      ? recoverAdmittedBasis(deps, msg.result.admission, model, authority, msg.requestId)
      : applyTextEditObstruction(deps, msg, model, authority);
  }
  if (msg.requestId !== model.textRequestId) {
    return shouldRecordIntermediateTextEditResult(authority, msg.requestId, model.textRequestId)
      ? applyIntermediateTextEditResult(deps, msg, model, authority)
      : [model, []];
  }
  if (textEditResultBlockedByEarlierObstruction(authority, msg.requestId)) {
    return applyBlockedDependentTextEdit(deps, msg, model, authority);
  }
  return applyAppliedTextEditResult(deps, msg, model, authority);
}

function applyIntermediateTextEditResult(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextEditResult }>,
  model: WorkspaceModel,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
): WorkspaceRuntimeResult {
  if (msg.result.kind !== WorkspaceTextResultKinds.Applied) {
    return [model, []];
  }
  const withCache = workspaceTextAuthorityWithCache(
    textAuthorityWithIntermediateEditReceipt(authority, msg.requestId, msg.result),
    msg.result.cache,
  );
  const withCurrentObservation = workspaceTextAuthorityWithCurrentJeditCommandObservation(withCache);
  const applied = {
    ...model, inlinePanel: undefined,
    textAuthority: withCurrentObservation,
  };
  return refreshAfterEdit(deps, applied);
}

function textAuthorityWithIntermediateEditReceipt(
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
  requestId: number,
  result: WorkspaceTextAppliedResult,
) {
  if (requestId === authority.pendingClientSeq) {
    return workspaceTextAuthorityWithAppliedJeditCommandReceipt(
      authority, requestId, result.receiptId, undefined,
      { causalTransition: result.causalTransition, lineChanges: result.lineChanges },
    );
  }
  const event = receivedJeditCommandEventForRequest(authority, requestId, result.receiptId);
  return {
    ...authority,
    pendingReceiptId: result.receiptId,
    lastReceiptId: result.receiptId,
    lastCommandEvent: event ?? authority.lastCommandEvent,
  };
}

function applyAppliedTextEditResult(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextEditResult }>,
  model: WorkspaceModel,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
): WorkspaceRuntimeResult {
  if (msg.result.kind !== WorkspaceTextResultKinds.Applied) {
    return [model, []];
  }
  const admittedMode = msg.requestId === authority.pendingClientSeq ? authority.pendingEditorMode : undefined;
  const admitted = workspaceTextAuthorityWithAppliedJeditCommandReceipt(
    authority, msg.requestId, msg.result.receiptId, undefined,
    { causalTransition: msg.result.causalTransition, lineChanges: msg.result.lineChanges },
  );
  if (!canReadingReplaceWholeEditor(msg.result.cache)) {
    return recoverAdmittedBasis(deps, msg.result, model, { ...admitted, pendingEditorMode: admittedMode }, msg.requestId);
  }
  const withCache = workspaceTextAuthorityWithCache(admitted, msg.result.cache);
  const withCurrentObservation = {
    ...workspaceTextAuthorityWithCurrentJeditCommandObservation(withCache),
    pendingEditorMode: undefined,
  };
  const applied = {
    ...model, inlinePanel: undefined,
    textAuthority: withCurrentObservation,
    editor: editorAfterTextEdit(model, withCurrentObservation, msg.result.cursorAfter, admittedMode),
  };
  return refreshAfterEdit(deps, applied);
}

/** Recover a missing or partial reading at the full byte range from the receipt. */
function recoverAdmittedBasis(
  deps: WorkspaceRuntimeDependencies,
  admitted: WorkspaceTextObstructedResult['admission'],
  model: WorkspaceModel,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
  admittedRequestId: number,
): WorkspaceRuntimeResult {
  if (admitted == null || admittedRequestId > model.textRequestId || model.editor == null) {
    return [model, []];
  }
  const requestId = model.textRequestId + 1;
  return [{
    ...model,
    textRequestId: requestId,
    textAuthority: workspaceTextAuthorityWithUnobservedBasis(authority, admitted),
  }, [rereadCmd(deps, authority, admitted.textBasis, model, requestId)]];
}

function rereadCmd(
  deps: WorkspaceRuntimeDependencies,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
  basis: TextWindowBasis,
  model: WorkspaceModel,
  requestId: number,
): Cmd<WorkspaceMsg> {
  return createWorkspaceTextRecoveryCmd({
    requestId,
    filePath: authority.filePath,
    bufferId: authority.bufferId,
    ...basis,
    productionTextSession: deps.productionTextSession,
    atMs: deps.nowMs(),
    aperture: workspaceTextApertureFromEditor({ scrollRow: model.editor?.scrollRow ?? 0 }, editorViewport(model).height),
  });
}

function applyTextEditObstruction(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextEditResult }>,
  model: WorkspaceModel,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
): WorkspaceRuntimeResult {
  if (msg.result.kind !== WorkspaceTextResultKinds.Obstructed) {
    return [model, []];
  }
  const admission = msg.result.admission;
  const admitted = admission?.textBasis;
  const textAuthority = admission == null
    ? workspaceTextAuthorityWithObstruction(authority, msg.requestId, msg.result.issue)
    : workspaceTextAuthorityWithUnobservedBasis({
      ...workspaceTextAuthorityWithAppliedJeditCommandReceipt(
        authority, msg.requestId, admission.receiptId, undefined, { causalTransition: admission.causalTransition },
      ),
      pendingEditorMode: msg.requestId === authority.pendingClientSeq ? authority.pendingEditorMode : undefined,
      lastObstruction: msg.result.issue,
    }, admission);
  const obstructed = { ...model, textAuthority };
  const [toasted, toastCommands] = pushRuntimeIssueToast(
    obstructed,
    msg.result.issue,
    deps.createNotificationTickCmd,
  );
  if (admitted == null || model.editor == null) {
    return [toasted, toastCommands];
  }
  // Echo admitted the edit but the read-back failed: re-read at the receipt's head, never a guessed one.
  const requestId = toasted.textRequestId + 1;
  return [{ ...toasted, textRequestId: requestId }, [
    ...toastCommands,
    rereadCmd(deps, authority, admitted, model, requestId),
  ]];
}

function applyBlockedDependentTextEdit(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextEditResult }>,
  model: WorkspaceModel,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
): WorkspaceRuntimeResult {
  if (msg.result.kind !== WorkspaceTextResultKinds.Applied) {
    return [model, []];
  }
  const issue = dependentEditBlockedIssue(msg.result.filePath, authority.blockedByClientSeq, deps.nowMs());
  const blocked = {
    ...model,
    textAuthority: workspaceTextAuthorityWithBlockedIntent(authority),
  };
  return pushRuntimeIssueToast(
    blocked,
    issue,
    deps.createNotificationTickCmd,
  );
}

function editorAfterTextEdit(
  model: WorkspaceModel,
  authority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
  cursorAfter: WorkspaceTextAppliedResult['cursorAfter'],
  admittedMode?: EditorMode,
) {
  const projected = workspaceModelWithTextAuthorityEditor(model, authority).editor;
  const editor = projected == null || admittedMode == null ? projected : { ...projected, mode: admittedMode };
  if (editor == null || cursorAfter == null) {
    return editor;
  }
  const viewport = editorViewport(model);
  return ensureEditorVisible({
    ...editor,
    cursorRow: cursorAfter.row,
    cursorCol: cursorAfter.column,
  }, viewport.width, viewport.height);
}

function applyTextCheckpointResult(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextCheckpointResult }>,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  const authority = model.textAuthority;
  if (
    authority.kind !== WorkspaceTextAuthorityKinds.Opened ||
    msg.requestId !== model.textRequestId ||
    !textCheckpointResultTargetsAuthority(authority, msg.result)
  ) {
    return [model, []];
  }
  if (msg.result.kind === WorkspaceTextResultKinds.Obstructed) {
    return pushRuntimeIssueToast(
      model,
      msg.result.issue,
      deps.createNotificationTickCmd,
    );
  }
  const textAuthority = workspaceTextAuthorityWithCheckpoint(
    authority,
    msg.result.checkpointId,
    msg.result.basisHeadId,
  );
  return [withTextAuthority(model, textAuthority), []];
}

function applyTextReadResult(
  deps: WorkspaceRuntimeDependencies,
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.TextReadResult }>,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  const authority = model.textAuthority;
  if (
    authority.kind !== WorkspaceTextAuthorityKinds.Opened ||
    msg.requestId !== model.textRequestId ||
    !textReadResultTargetsAuthority(authority, msg.result)
  ) {
    return [model, []];
  }
  if (msg.result.kind === WorkspaceTextResultKinds.Obstructed) {
    return pushRuntimeIssueToast(
      model,
      msg.result.issue,
      deps.createNotificationTickCmd,
    );
  }
  const owed = authority.unobservedTextBasis;
  if (owed && (owed.basisHeadId !== msg.result.cache.textBasis.basisHeadId || !canReadingReplaceWholeEditor(msg.result.cache))) {
    return [model, []];
  }
  const textAuthority = workspaceTextAuthorityWithCache(authority, msg.result.cache);
  const editor = editorAfterTextEdit(model, textAuthority, owed?.cursorAfter, admittedRecoveryMode(authority));
  return [{ ...model, textAuthority, editor }, []];
}

function refreshAfterOpen(
  deps: WorkspaceRuntimeDependencies,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  return beginEditorProjectionRefresh(model, { refreshGraft: model.graftDrawerOpen }, deps);
}

function refreshAfterEdit(
  deps: WorkspaceRuntimeDependencies,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  return beginEditorSourceHighlightRefresh(model, deps);
}

function withTextAuthority(
  model: WorkspaceModel,
  textAuthority: Extract<WorkspaceModel['textAuthority'], { kind: typeof WorkspaceTextAuthorityKinds.Opened }>,
): WorkspaceModel {
  return workspaceModelWithTextAuthorityEditor(model, textAuthority);
}
