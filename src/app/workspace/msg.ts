import type { FileExplorerPreviewMessage } from './file-explorer-preview.js';
import type { RuntimeIssue } from "@flyingrobots/bijou-tui";
import type { GraftDiagnosticsReport } from "../../ports/graft-diagnostics.js";
import type { GraftInfo } from "../../ports/graft-session.js";
import type { DrawerKind } from "../../ui/drawer-layout.js";
import type { ProfilerMsg } from "../raytracer-profiler.js";
import type { SourceHighlightMsg } from "../source-highlight-session.js";
import type { JeditWhyRangeReport } from "../../ports/jedit-why-range.js";
import type { JeditWhyReport } from "./command-provenance.js";
import type { ProductionTextObstruction } from "./production-text-session.js";
import type { WorkspaceInlinePanelAnchor } from "./workspace-inline-panel.js";
import type { WorkspaceInlinePanelReport } from "./workspace-why-range.js";
import type {
  WorkspaceCommandLineFilePreviewSelection,
  WorkspaceFilePreviewResult,
  WorkspaceCommandLineFilePreviewMsg,
} from "./command-completion-preview.js";
import type {
  WorkspaceTextCheckpointResult,
  WorkspaceTextEditResult,
  WorkspaceTextExportResult,
  WorkspaceTextOpenResult,
  WorkspaceTextReadCommandResult,
} from "./workspace-text-results.js";
import type { WorkspaceBufferCausalLineChanges } from "./workspace-causal-line-changes.js";

const WORKSPACE_MESSAGE_DRAWER_PROGRESS = "drawer-progress";
const WORKSPACE_MESSAGE_GRAFT_DIAGNOSTICS = "graft-diagnostics";
const WORKSPACE_MESSAGE_GRAFT_INFO = "graft-info";
const WORKSPACE_MESSAGE_TOGGLE_PROFILER = "toggle-profiler";
const WORKSPACE_MESSAGE_NOTIFICATION_TICK = "notification-tick";
const WORKSPACE_MESSAGE_TIME_TICK = "time-tick";
const WORKSPACE_MESSAGE_TOGGLE_PERF = "toggle-perf";
const WORKSPACE_MESSAGE_STARTUP_FILE_DRAWER_PROGRESS =
  "startup-file-drawer-progress";
const WORKSPACE_MESSAGE_RUNTIME_ISSUE = "runtime-issue";
const WORKSPACE_MESSAGE_TEXT_OPEN_RESULT = "text-open-result";
const WORKSPACE_MESSAGE_TEXT_EDIT_RESULT = "text-edit-result";
const WORKSPACE_MESSAGE_TEXT_CHECKPOINT_RESULT = "text-checkpoint-result";
const WORKSPACE_MESSAGE_TEXT_EXPORT_RESULT = "text-export-result";
const WORKSPACE_MESSAGE_TEXT_READ_RESULT = "text-read-result";
const WORKSPACE_MESSAGE_CAUSAL_LINE_CHANGES_RESULT =
  "causal-line-changes-result";
const WORKSPACE_MESSAGE_WHY_RANGE_RESULT = "why-range-result";
const WORKSPACE_MESSAGE_INLINE_REPORT_RESULT = "inline-report-result";
const WORKSPACE_MESSAGE_COMMAND_LINE_FILE_PREVIEW_RESULT =
  "command-line-file-preview-result";
const WORKSPACE_WHY_RANGE_OUTCOME_RANGE = "range";
const WORKSPACE_WHY_RANGE_OUTCOME_OBSTRUCTED = "obstructed";
const WORKSPACE_WHY_RANGE_OUTCOME_FALLBACK = "fallback";
const WORKSPACE_INPUT_MESSAGE_RESIZE = "resize";
const WORKSPACE_INPUT_MESSAGE_KEY = "key";
const WORKSPACE_INPUT_MESSAGE_MOUSE = "mouse";

export const WorkspaceMessageTypes = Object.freeze({
  FileExplorerPreviewResult: 'file-explorer-preview-result',
  DrawerProgress: WORKSPACE_MESSAGE_DRAWER_PROGRESS,
  GraftDiagnostics: WORKSPACE_MESSAGE_GRAFT_DIAGNOSTICS,
  GraftInfo: WORKSPACE_MESSAGE_GRAFT_INFO,
  ToggleProfiler: WORKSPACE_MESSAGE_TOGGLE_PROFILER,
  NotificationTick: WORKSPACE_MESSAGE_NOTIFICATION_TICK,
  TimeTick: WORKSPACE_MESSAGE_TIME_TICK,
  TogglePerf: WORKSPACE_MESSAGE_TOGGLE_PERF,
  StartupFileDrawerProgress: WORKSPACE_MESSAGE_STARTUP_FILE_DRAWER_PROGRESS,
  RuntimeIssue: WORKSPACE_MESSAGE_RUNTIME_ISSUE,
  TextOpenResult: WORKSPACE_MESSAGE_TEXT_OPEN_RESULT,
  TextEditResult: WORKSPACE_MESSAGE_TEXT_EDIT_RESULT,
  TextCheckpointResult: WORKSPACE_MESSAGE_TEXT_CHECKPOINT_RESULT,
  TextExportResult: WORKSPACE_MESSAGE_TEXT_EXPORT_RESULT,
  TextReadResult: WORKSPACE_MESSAGE_TEXT_READ_RESULT,
  CausalLineChangesResult: WORKSPACE_MESSAGE_CAUSAL_LINE_CHANGES_RESULT,
  WhyRangeResult: WORKSPACE_MESSAGE_WHY_RANGE_RESULT,
  InlineReportResult: WORKSPACE_MESSAGE_INLINE_REPORT_RESULT,
  CommandLineFilePreviewResult:
    WORKSPACE_MESSAGE_COMMAND_LINE_FILE_PREVIEW_RESULT,
});

export const WorkspaceInputMessageTypes = Object.freeze({
  Resize: WORKSPACE_INPUT_MESSAGE_RESIZE,
  Key: WORKSPACE_INPUT_MESSAGE_KEY,
  Mouse: WORKSPACE_INPUT_MESSAGE_MOUSE,
});

export const WorkspaceWhyRangeOutcomeKinds = Object.freeze({
  Range: WORKSPACE_WHY_RANGE_OUTCOME_RANGE,
  Obstructed: WORKSPACE_WHY_RANGE_OUTCOME_OBSTRUCTED,
  Fallback: WORKSPACE_WHY_RANGE_OUTCOME_FALLBACK,
});

export type WorkspaceWhyRangeOutcome =
  | {
      readonly kind: typeof WorkspaceWhyRangeOutcomeKinds.Range;
      readonly report: JeditWhyRangeReport;
    }
  | {
      readonly kind: typeof WorkspaceWhyRangeOutcomeKinds.Obstructed;
      readonly obstruction: ProductionTextObstruction;
    }
  | {
      readonly kind: typeof WorkspaceWhyRangeOutcomeKinds.Fallback;
    };

export type WorkspaceMsg =
  | ({ readonly type: typeof WorkspaceMessageTypes.FileExplorerPreviewResult } & FileExplorerPreviewMessage)
  | {
      type: typeof WorkspaceMessageTypes.DrawerProgress;
      kind: DrawerKind;
      value: number;
    }
  | {
      type: typeof WorkspaceMessageTypes.GraftDiagnostics;
      requestId: number;
      report: GraftDiagnosticsReport;
    }
  | {
      type: typeof WorkspaceMessageTypes.GraftInfo;
      requestId: number;
      info: GraftInfo;
    }
  | ProfilerMsg
  | { type: typeof WorkspaceMessageTypes.ToggleProfiler }
  | SourceHighlightMsg
  | { type: typeof WorkspaceMessageTypes.NotificationTick; atMs: number }
  | { type: typeof WorkspaceMessageTypes.TimeTick; time: number }
  | { type: typeof WorkspaceMessageTypes.TogglePerf }
  | {
      type: typeof WorkspaceMessageTypes.StartupFileDrawerProgress;
      value: number;
    }
  | { type: typeof WorkspaceMessageTypes.RuntimeIssue; issue: RuntimeIssue }
  | {
      type: typeof WorkspaceMessageTypes.TextOpenResult;
      requestId: number;
      result: WorkspaceTextOpenResult;
    }
  | {
      type: typeof WorkspaceMessageTypes.TextEditResult;
      requestId: number;
      result: WorkspaceTextEditResult;
    }
  | {
      type: typeof WorkspaceMessageTypes.TextCheckpointResult;
      requestId: number;
      result: WorkspaceTextCheckpointResult;
    }
  | {
      type: typeof WorkspaceMessageTypes.TextExportResult;
      requestId: number;
      result: WorkspaceTextExportResult;
    }
  | {
      type: typeof WorkspaceMessageTypes.TextReadResult;
      requestId: number;
      result: WorkspaceTextReadCommandResult;
    }
  | {
      type: typeof WorkspaceMessageTypes.CausalLineChangesResult;
      bufferId: string;
      basisHeadId?: string;
      nextHeadId: string;
      lineChanges: WorkspaceBufferCausalLineChanges;
    }
  | {
      type: typeof WorkspaceMessageTypes.WhyRangeResult;
      bufferId: string;
      outcome: WorkspaceWhyRangeOutcome;
      fallbackReport: JeditWhyReport;
      anchor: WorkspaceInlinePanelAnchor;
      atMs: number;
    }
  | {
      type: typeof WorkspaceMessageTypes.InlineReportResult;
      bufferId: string;
      report: WorkspaceInlinePanelReport;
      anchor: WorkspaceInlinePanelAnchor;
      atMs: number;
    }
  | {
      type: typeof WorkspaceMessageTypes.CommandLineFilePreviewResult;
      requestId: number;
      selection: WorkspaceCommandLineFilePreviewSelection;
      result: WorkspaceFilePreviewResult;
    };

export function workspaceSourceHighlightMessage(
  msg: SourceHighlightMsg,
): WorkspaceMsg {
  return msg;
}

export function workspaceCommandLineFilePreviewMessage(
  msg: WorkspaceCommandLineFilePreviewMsg,
): WorkspaceMsg {
  return {
    type: WorkspaceMessageTypes.CommandLineFilePreviewResult,
    ...msg,
  };
}
