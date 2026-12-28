import type { HistoryGrant } from '../../ports/echo-history.js';
import type { RuntimeIssue } from '@flyingrobots/bijou-tui';
import type { EditorFileFingerprint } from '../../ports/editor-file.js';
import type { TextBufferCausalTransition } from '../../ports/text-authority-evidence.js';
import type { TextPosition } from './workspace-text-position.js';
import type { WorkspaceTextHostBasisKind } from './workspace-text-authority.js';
import type { WorkspaceBufferCausalLineChanges } from './workspace-buffer-durability.js';
import type { ApplyIntentResult } from '../../ports/text-authority-evidence.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';
import type { WorkspaceMaterializationKind } from './workspace-materialization.js';

const RESULT_OPENED = 'opened';
const RESULT_APPLIED = 'applied';
const RESULT_CHECKPOINTED = 'checkpointed';
const RESULT_EXPORTED = 'exported';
const RESULT_READ = 'read';
const RESULT_OBSTRUCTED = 'obstructed';

export const WorkspaceTextResultKinds = Object.freeze({
  Opened: RESULT_OPENED,
  Applied: RESULT_APPLIED,
  Checkpointed: RESULT_CHECKPOINTED,
  Exported: RESULT_EXPORTED,
  Read: RESULT_READ,
  Obstructed: RESULT_OBSTRUCTED,
} as const);

export interface WorkspaceTextOpenedResult {
  readonly history?: HistoryGrant;
  readonly kind: typeof RESULT_OPENED;
  readonly filePath: string;
  readonly bufferId: string;
  readonly readOnly: boolean;
  readonly materialization: WorkspaceMaterializationKind;
  readonly hostBasis: WorkspaceTextHostBasisKind;
  readonly hostFingerprint?: EditorFileFingerprint;
  /** The head the host anchored to the opened file bytes; never the current head when they differ. */
  readonly importHeadId: string;
  readonly initialLines: readonly string[];
  readonly cache: WorkspaceTextReadingCache;
}

export interface WorkspaceTextAppliedResult {
  readonly kind: typeof RESULT_APPLIED;
  readonly filePath: string;
  readonly bufferId: string;
  readonly receiptId: string;
  readonly textBasis: ApplyIntentResult['textBasis'];
  readonly causalTransition?: TextBufferCausalTransition;
  readonly lineChanges: WorkspaceBufferCausalLineChanges;
  readonly cache: WorkspaceTextReadingCache;
  readonly cursorAfter?: TextPosition;
}

export interface WorkspaceTextCheckpointedResult {
  readonly kind: typeof RESULT_CHECKPOINTED;
  readonly filePath: string;
  readonly bufferId: string;
  readonly checkpointId: string;
  readonly basisHeadId: string;
}

export interface WorkspaceTextExportedResult {
  readonly kind: typeof RESULT_EXPORTED;
  readonly filePath: string;
  readonly bufferId: string;
  readonly readingId: string;
  readonly basisHeadId: string;
  readonly hostFingerprint: EditorFileFingerprint;
}

export interface WorkspaceTextReadResult {
  readonly kind: typeof RESULT_READ;
  readonly filePath: string;
  readonly bufferId: string;
  readonly cache: WorkspaceTextReadingCache;
}

export interface WorkspaceTextObstructedResult {
  readonly kind: typeof RESULT_OBSTRUCTED;
  readonly filePath: string;
  readonly issue: RuntimeIssue;
  /**
   * Set when Echo admitted the edit but the reading after it failed: the basis from the commit receipt,
   * the only head the editor may re-read at.
   */
  readonly admission?: Pick<ApplyIntentResult, 'receiptId' | 'causalTransition' | 'textBasis'> &
    Pick<WorkspaceTextAppliedResult, 'bufferId' | 'cursorAfter'>;
}

export type WorkspaceTextOpenResult =
  | WorkspaceTextOpenedResult
  | WorkspaceTextObstructedResult;

export type WorkspaceTextEditResult =
  | WorkspaceTextAppliedResult
  | WorkspaceTextObstructedResult;

export type WorkspaceTextCheckpointResult =
  | WorkspaceTextCheckpointedResult
  | WorkspaceTextObstructedResult;

export type WorkspaceTextExportResult =
  | WorkspaceTextExportedResult
  | WorkspaceTextObstructedResult;

export type WorkspaceTextReadCommandResult =
  | WorkspaceTextReadResult
  | WorkspaceTextObstructedResult;
