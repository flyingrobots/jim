import { keyToText } from './workspace-key.js';
import { CommittedText } from './committed-text.js';
import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { hasFocusablePeers } from '../../ui/panel-focus.js';
import { focusCycleState } from './focus.js';
import type { WorkspaceModel } from './model.js';
import { EditorKeys } from './editor/key.js';
import {
  planWorkspaceTextBackspace,
  planWorkspaceTextDeleteUnderCursor,
  planWorkspaceTextInsert,
  type WorkspaceTextDeletePlan,
  type WorkspaceTextInsertPlan,
  type WorkspaceTextUnsupportedPlan,
} from './workspace-text-edit-planner.js';

const INSERT_TAB_TEXT = '  ';
const INSERT_NEWLINE_TEXT = '\n';
const SPECIAL_INSERT_TEXT_BY_KEY = new Map<string, string>([
  [EditorKeys.Enter, INSERT_NEWLINE_TEXT],
  [EditorKeys.Tab, INSERT_TAB_TEXT],
]);

export interface ProductionTextEditProposal {
  readonly plan: WorkspaceTextInsertPlan | WorkspaceTextDeletePlan | WorkspaceTextUnsupportedPlan;
}

export function canEditorTabIndent(model: WorkspaceModel): boolean {
  return !hasFocusablePeers(focusCycleState(model));
}

export function productionInsertEditProposal(
  msg: KeyMsg,
  model: WorkspaceModel,
): ProductionTextEditProposal | undefined {
  const editor = model.editor;
  if (editor == null) {
    return undefined;
  }
  const insertText = insertTextFromKey(msg, model);
  if (insertText != null) {
    return { plan: planWorkspaceTextInsert(editor, insertText) };
  }
  if (msg.key === EditorKeys.Backspace) {
    return { plan: planWorkspaceTextBackspace(editor) };
  }
  return msg.key === EditorKeys.Delete
    ? { plan: planWorkspaceTextDeleteUnderCursor(editor) }
    : undefined;
}

export function insertTextFromKey(msg: KeyMsg, model: WorkspaceModel): string | undefined {
  if (msg.ctrl || msg.alt || (msg.key === EditorKeys.Tab && !canEditorTabIndent(model))) {
    return undefined;
  }
  if (msg instanceof CommittedText) return msg.text;
  const special = SPECIAL_INSERT_TEXT_BY_KEY.get(msg.key);
  return special ?? keyToText(msg);
}
