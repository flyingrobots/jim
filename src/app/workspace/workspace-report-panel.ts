import type { Cmd } from '@flyingrobots/bijou-tui';
import {
  NotificationPlacements,
  NotificationTones,
  NotificationVariants,
  pushNotificationToast,
} from '../../ui/feedback.js';
import { closeWorkspaceCommandLine } from './command-line.js';
import type { WorkspaceKeyBindingContext } from './key-binding-context.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceMsg } from './msg.js';
import type { WorkspaceInlinePanelTone } from './workspace-inline-panel.js';
import {
  modelWithWorkspaceInlinePanel,
  WORKSPACE_INLINE_PANEL_TONE,
} from './workspace-why-range.js';

export interface WorkspaceReport {
  readonly title: string;
  readonly message: string;
  readonly tone: WorkspaceInlinePanelTone;
}

/**
 * Closes the command line and shows a report where `:help` and `:why` show
 * theirs: the inline panel at the cursor, or a toast when no file is open.
 */
export function showWorkspaceReport(
  model: WorkspaceModel,
  report: WorkspaceReport,
  context: WorkspaceKeyBindingContext,
): [WorkspaceModel, Cmd<WorkspaceMsg>[]] {
  const closed = closeWorkspaceCommandLine(model);
  return closed.editor == null
    ? pushNotificationToast(
        closed,
        {
          title: report.title,
          message: report.message,
          variant: NotificationVariants.Toast,
          tone: report.tone === WORKSPACE_INLINE_PANEL_TONE.Warning
            ? NotificationTones.Warning
            : NotificationTones.Info,
          placement: NotificationPlacements.LowerRight,
        },
        context.nowMs(),
        context.createNotificationTickCmd,
      )
    : [modelWithWorkspaceInlinePanel(closed, report), []];
}
