import { keyToText } from './workspace-key.js';
import { lineSeparatorBeforeRow } from './editor-editing-core.js';
import { CommittedText } from './committed-text.js';
import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { hasFocusablePeers } from '../../ui/panel-focus.js';
import { focusCycleState } from './focus.js';
import type { WorkspaceModel } from './model.js';
import type { EditorState } from './editor/model.js';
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
  if (editor == null || (msg.key === EditorKeys.Tab && !canEditorTabIndent(model))) {
    return undefined;
  }
  const insertText = insertTextFromKey(msg, editor);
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

function insertTextFromKey(msg: KeyMsg, editor: EditorState): string | undefined {
  if (msg.ctrl || msg.alt) {
    return undefined;
  }
  if (msg instanceof CommittedText) return msg.text;
  if (msg.key === EditorKeys.Enter) {
    return lineSeparatorBeforeRow(editor.lines, editor.cursorRow + 1);
  }
  return msg.key === EditorKeys.Tab ? INSERT_TAB_TEXT : keyToText(msg);
}
