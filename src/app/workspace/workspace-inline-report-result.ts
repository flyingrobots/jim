import type { WorkspaceModel } from './model.js';
import type { WorkspaceMsg, WorkspaceMessageTypes } from './msg.js';
import type { WorkspaceRuntimeResult } from './workspace-runtime-dependencies.js';
import { WorkspaceTextAuthorityKinds } from './workspace-text-authority.js';
import { modelWithWorkspaceInlinePanelAtAnchor } from './workspace-why-range.js';

/**
 * Shows an asynchronous command's report in the inline panel. A result is
 * dropped when the buffer or the cursor moved on, like a `:why` range result.
 */
export function applyWorkspaceInlineReportResult(
  msg: Extract<WorkspaceMsg, { type: typeof WorkspaceMessageTypes.InlineReportResult }>,
  model: WorkspaceModel,
): WorkspaceRuntimeResult {
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || authority.bufferId !== msg.bufferId) {
    return [model, []];
  }
  return [modelWithWorkspaceInlinePanelAtAnchor(model, msg.report, msg.anchor), []];
}
