import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { JEDIT_MARKDOWN_PREVIEW_TOGGLE_KEY, JEDIT_SETTINGS_TOGGLE_KEY } from '../keybindings.js';
import { isFooterToggleKey } from '../../ui/feedback.js';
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

interface QueuedKey {
  readonly key: KeyMsg;
  readonly next?: QueuedKey;
}

// Append to the back stack, then reverse it only when the front runs out.
// Each key moves at most once during a drain and older snapshots stay intact.
export interface QueuedInput {
  readonly bufferId: string;
  readonly requestId: number;
  readonly recoveryHead?: string;
  readonly front: QueuedKey;
  readonly back?: QueuedKey;
}

type Dispatch = (message: WorkspaceRuntimeMsg, model: WorkspaceModel) => WorkspaceRuntimeResult;

function sourceEditor(model: WorkspaceModel): boolean {
  return model.editor != null && model.viewMode === ViewModes.Source;
}

function overlayOwnsInput(model: WorkspaceModel): boolean {
  return model.quitConfirmOpen || model.settingsOpen || model.commandLine?.active || model.startupFileModalOpen;
}

function normalShortcut(key: KeyMsg, model: WorkspaceModel): boolean {
  // An earlier queued change may enter Insert before this printable key.
  if (model.queuedInput || model.editor?.mode !== EditorModes.Normal) return false;
  const authority = model.textAuthority;
  if (authority.kind === WorkspaceTextAuthorityKinds.Opened && authority.pendingEditorMode === EditorModes.Insert) return false;
  return key.key === JEDIT_MARKDOWN_PREVIEW_TOGGLE_KEY || key.key === WorkspaceKeys.Q || key.key === WorkspaceKeys.Backtick || isFooterToggleKey(key);
}

function mayQueue(key: KeyMsg, model: WorkspaceModel): boolean {
  if (model.focusPane !== FocusPanes.Editor || !sourceEditor(model) || overlayOwnsInput(model)) return false;
  if (key.ctrl || key.alt) return isSave(key);
  if (key.key === JEDIT_SETTINGS_TOGGLE_KEY) return false;
  return !normalShortcut(key, model);
}

function isSave(key: KeyMsg): boolean {
  return key.ctrl && !key.alt && key.key === WorkspaceKeys.S;
}

function reverseKeys(back: QueuedKey | undefined): QueuedKey | undefined {
  let front: QueuedKey | undefined;
  for (let node = back; node; node = node.next) {
    front = { key: node.key, next: front };
  }
  return front;
}

function pendingInput(model: WorkspaceModel, front: QueuedKey, back?: QueuedKey): QueuedInput | undefined {
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || !hasPendingProductionTextProposal(authority)) {
    return undefined;
  }
  return { bufferId: authority.bufferId, requestId: model.textRequestId, front, back };
}

// Queued keys belong to the editor that accepted them, even if focus has moved
// to a drawer or a confirmation since then. Keep live input routed normally.
function drain(input: QueuedInput, result: WorkspaceRuntimeResult, dispatch: Dispatch): WorkspaceRuntimeResult {
  const [model, commands] = result;
  const { focusPane, quitConfirmOpen, settingsOpen, commandLine } = model;
  if (focusPane === FocusPanes.Editor && !quitConfirmOpen && !settingsOpen && !commandLine?.active) {
    return replayKeys(input, result, dispatch);
  }
  const editorContext = {
    ...model, focusPane: FocusPanes.Editor, quitConfirmOpen: false, settingsOpen: false,
    commandLine: { ...commandLine, active: false },
  };
  const [next, effects] = replayKeys(input, [editorContext, commands], dispatch);
  return [{ ...next, focusPane, quitConfirmOpen, settingsOpen, commandLine }, effects];
}

// Re-plan only after the host supplies the next basis. Never cache byte offsets from an earlier editor.
function replayKeys(input: QueuedInput, result: WorkspaceRuntimeResult, dispatch: Dispatch): WorkspaceRuntimeResult {
  let current: WorkspaceModel = { ...result[0], queuedInput: undefined };
  const commands = [...result[1]];
  let front: QueuedKey | undefined = input.front;
  let back = input.back;
  while (front) {
    const [next, effects] = dispatch(front.key, current);
    front = front.next;
    if (!front) {
      front = reverseKeys(back);
      back = undefined;
    }
    commands.push(...effects);
    current = next;
    if (front && hasPendingProductionTextProposal(next.textAuthority)) {
      return [{ ...next, queuedInput: pendingInput(next, front, back) }, commands];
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
      ? { ...input, back: { key: msg, next: input.back } }
      : pendingInput(model, { key: msg });
    if (queuedInput) return [{ ...model, queuedInput }, []];
  }
  const result = dispatch(msg, model);
  if (!input) return result;
  return settleInput(input, msg, result, dispatch);
}

function matchesBuffer(input: QueuedInput, model: WorkspaceModel): boolean {
  const authority = model.textAuthority;
  return authority.kind === WorkspaceTextAuthorityKinds.Opened && input.bufferId === authority.bufferId
    && sourceEditor(model) && input.requestId === model.textRequestId;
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
