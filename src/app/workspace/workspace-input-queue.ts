import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { FocusPanes } from '../../ports/workspace-focus.js';
import { EditorModes } from './editor/mode.js';
import { ViewModes } from './view-mode.js';
import { WorkspaceInputMessageTypes, WorkspaceMessageTypes } from './msg.js';
import type { WorkspaceModel } from './model.js';
import { WorkspaceKeys } from './workspace-key.js';
import type { WorkspaceRuntimeMsg, WorkspaceRuntimeResult } from './workspace-runtime-dependencies.js';
import {
  hasPendingProductionTextProposal, WorkspaceTextAuthorityKinds, WorkspaceTextIntentStatuses,
} from './workspace-text-authority.js';

export interface QueuedInput {
  readonly bufferId: string;
  readonly requestId: number;
  readonly recoveryHead?: string;
  readonly keys: readonly KeyMsg[];
}

type Dispatch = (message: WorkspaceRuntimeMsg, model: WorkspaceModel) => WorkspaceRuntimeResult;

function acceptsInsertInput(model: WorkspaceModel): boolean {
  if (!model.editor || model.viewMode !== ViewModes.Source) return false;
  const authority = model.textAuthority;
  return model.editor.mode === EditorModes.Insert
    || (authority.kind === WorkspaceTextAuthorityKinds.Opened && authority.pendingEditorMode === EditorModes.Insert);
}

function mayQueue(key: KeyMsg, model: WorkspaceModel): boolean {
  if (model.focusPane !== FocusPanes.Editor || !acceptsInsertInput(model) || model.quitConfirmOpen || model.settingsOpen) return false;
  if (key.ctrl || key.alt) return isSave(key);
  return true;
}

function isSave(key: KeyMsg): boolean {
  return key.ctrl && !key.alt && key.key === WorkspaceKeys.S;
}

function pendingInput(model: WorkspaceModel, keys: readonly KeyMsg[]): QueuedInput | undefined {
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || !hasPendingProductionTextProposal(authority)) {
    return undefined;
  }
  return { bufferId: authority.bufferId, requestId: model.textRequestId, keys };
}

// Queued keys belong to the editor that accepted them, even if focus has moved
// to a drawer or a confirmation since then. Keep live input routed normally.
function replayEditorKey(key: KeyMsg, model: WorkspaceModel, dispatch: Dispatch): WorkspaceRuntimeResult {
  const { focusPane, quitConfirmOpen, settingsOpen, commandLine } = model;
  if (focusPane === FocusPanes.Editor && !quitConfirmOpen && !settingsOpen && !commandLine?.active) {
    return dispatch(key, model);
  }
  const [next, effects] = dispatch(key, {
    ...model, focusPane: FocusPanes.Editor, quitConfirmOpen: false, settingsOpen: false,
    commandLine: { ...commandLine, active: false },
  });
  return [{ ...next, focusPane, quitConfirmOpen, settingsOpen, commandLine }, effects];
}

// Re-plan only after the host supplies the next basis. Never cache byte offsets from an earlier editor.
function drain(input: QueuedInput, result: WorkspaceRuntimeResult, dispatch: Dispatch): WorkspaceRuntimeResult {
  let current: WorkspaceModel = { ...result[0], queuedInput: undefined };
  const commands = [...result[1]];
  for (const [index, key] of input.keys.entries()) {
    const [next, effects] = replayEditorKey(key, current, dispatch);
    commands.push(...effects);
    current = next;
    if (index + 1 < input.keys.length && hasPendingProductionTextProposal(next.textAuthority)) {
      return [{ ...next, queuedInput: pendingInput(next, input.keys.slice(index + 1)) }, commands];
    }
  }
  return [current, commands];
}

export function updateWithQueuedInput(
  msg: WorkspaceRuntimeMsg, model: WorkspaceModel, dispatch: Dispatch,
): WorkspaceRuntimeResult {
  const input = model.queuedInput;
  if (input && !matchesBuffer(input, model)) return dispatch(msg, { ...model, queuedInput: undefined });
  if (msg.type === WorkspaceInputMessageTypes.Key && mayQueue(msg, model)) {
    const queuedInput = input
      ? { ...input, keys: [...input.keys, msg] }
      : pendingInput(model, [msg]);
    if (queuedInput) return [{ ...model, queuedInput }, []];
  }
  const result = dispatch(msg, model);
  if (!input) return result;
  return settleInput(input, msg, result, dispatch);
}

function matchesBuffer(input: QueuedInput, model: WorkspaceModel): boolean {
  const authority = model.textAuthority;
  return authority.kind === WorkspaceTextAuthorityKinds.Opened && input.bufferId === authority.bufferId
    && acceptsInsertInput(model) && input.requestId === model.textRequestId;
}

function settleInput(
  input: QueuedInput, msg: WorkspaceRuntimeMsg, result: WorkspaceRuntimeResult, dispatch: Dispatch,
): WorkspaceRuntimeResult {
  const [next, commands] = result;
  const authority = next.textAuthority;
  const cancelled: WorkspaceRuntimeResult = [{ ...next, queuedInput: undefined }, commands];
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || input.bufferId !== authority.bufferId) return cancelled;
  const recovering = continueReadBack(input, msg, next);
  if (recovering) return [recovering, commands];
  if (!matchesBuffer(input, next)) return cancelled;
  if (input.recoveryHead) return afterReadBack(input, msg, result, dispatch);
  if (!settledEdit(input, msg, next)) return result;
  return authority.pendingIntentStatus === WorkspaceTextIntentStatuses.Admitted ? drain(input, result, dispatch) : cancelled;
}

function settledEdit(input: QueuedInput, msg: WorkspaceRuntimeMsg, model: WorkspaceModel): boolean {
  return msg.type === WorkspaceMessageTypes.TextEditResult && input.requestId === msg.requestId
    && !hasPendingProductionTextProposal(model.textAuthority);
}

function continueReadBack(input: QueuedInput, msg: WorkspaceRuntimeMsg, model: WorkspaceModel): WorkspaceModel | undefined {
  const authority = model.textAuthority;
  if (msg.type !== WorkspaceMessageTypes.TextEditResult || msg.requestId !== input.requestId || input.recoveryHead) return;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || !authority.unobservedTextBasis) return;
  if (authority.pendingIntentStatus !== WorkspaceTextIntentStatuses.Admitted) return;
  const recoveryHead = authority.unobservedTextBasis.basisHeadId;
  return { ...model, queuedInput: { ...input, recoveryHead, requestId: model.textRequestId } };
}

function afterReadBack(
  input: QueuedInput, msg: WorkspaceRuntimeMsg, result: WorkspaceRuntimeResult, dispatch: Dispatch,
): WorkspaceRuntimeResult {
  if (msg.type !== WorkspaceMessageTypes.TextReadResult || msg.requestId !== input.requestId) return result;
  const [next, commands] = result;
  const authority = next.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || authority.unobservedTextBasis
    || authority.cache?.textBasis.basisHeadId !== input.recoveryHead) {
    return [{ ...next, queuedInput: undefined }, commands];
  }
  return drain(input, result, dispatch);
}
