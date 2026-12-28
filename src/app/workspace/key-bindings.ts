import { clearPendingNormal } from './focus.js';
import type { Cmd, KeyMsg } from '@flyingrobots/bijou-tui';
import { updateCommandLineKey } from './command-line-key-bindings.js';
import { updateFocusedPaneKey } from './focused-pane-key-bindings.js';
import {
  updateForceQuitWorkspaceKey,
  updateGlobalWorkspaceKey,
  updateHardGlobalWorkspaceKey,
  updateQuitConfirmationKey,
} from './global-key-bindings.js';
import type { WorkspaceKeyBindingContext } from './key-binding-context.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceMsg } from './msg.js';
import { clearWorkspaceInlinePanelAfterKey } from './workspace-inline-panel.js';
import { updateSettingsKey } from './settings-key-bindings.js';
import { updateStartupFileModalKey } from './startup-file-modal-key-bindings.js';
import { updateTitleScreenKey } from './title-screen-key-bindings.js';
import { updateFileSearchInputKey } from './file-search-input-key.js';

export type { UpdateFromKeyDeps } from './key-binding-context.js';

type KeyBindingResult = [WorkspaceModel, Cmd<WorkspaceMsg>[]];

export function updateFromKey(
  msg: KeyMsg,
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
): KeyBindingResult {
  const shortcut = updatePriorityKey(msg, model, context)
    ?? updateFileSearchInputKey(msg, model)
    ?? updateHardGlobalWorkspaceKey(msg, model)
    ?? updateWorkspaceOverlayKey(msg, model, context)
    ?? updateGlobalWorkspaceKey(msg, model, context);
  const [next, effects] = shortcut ?? updateFocusedPaneKey(msg, model, context);
  const workspace = shortcut ? cancelEditorChord(next) : next;
  return [
    clearWorkspaceInlinePanelAfterKey(msg, workspace),
    effects,
  ];
}

// Ctrl+C must quit even while Leader capture owns every other key.
function updatePriorityKey(
  msg: KeyMsg,
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
): KeyBindingResult | undefined {
  return updateForceQuitWorkspaceKey(msg, model)
    ?? updateQuitConfirmationKey(msg, model)
    ?? (model.settingsOpen && model.leaderCaptureActive ? updateSettingsKey(msg, model, context) : undefined);
}

function updateWorkspaceOverlayKey(
  msg: KeyMsg,
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
) {
  return updateStartupFileModalKey(msg, model, context)
    ?? updateSettingsKey(msg, model, context)
    ?? updateCommandLineKey(msg, model, context)
    ?? updateTitleScreenKey(msg, model);
}

// A workspace shortcut interrupts the editor command even if focus stays on the same pane.
function cancelEditorChord(model: WorkspaceModel): WorkspaceModel {
  if (!model.editor) return model;
  const editor = clearPendingNormal(model.editor);
  return editor === model.editor ? model : { ...model, editor };
}
