import type { Cmd, RuntimeIssue } from '@flyingrobots/bijou-tui';
import type { ByteOffset } from '../../domain/graph-rope-types.js';
import {
  CheckpointKinds,
  type TextWindowBasis,
} from '../../ports/text-authority-evidence.js';
import type { EditorFileFingerprint, EditorFilePort } from '../../ports/editor-file.js';
import { editorFileFingerprintFromText } from '../../ports/editor-file-fingerprint.js';
import { snapshotLines } from '../editor-lines.js';
import {
  ProductionTextSessionOutcomeKinds,
  type ProductionTextSession,
  type ProductionTextViewportAperture,
} from './production-text-session.js';
import { RuntimeIssueLevels, RuntimeIssueSources } from './runtime-issue.js';
import { WorkspaceMessageTypes, type WorkspaceMsg } from './msg.js';
import type { EditorState } from './editor/model.js';
import type { TextPosition } from './workspace-text-position.js';
import {
  WorkspaceTextResultKinds,
  type WorkspaceTextCheckpointResult,
  type WorkspaceTextEditResult,
  type WorkspaceTextExportResult,
  type WorkspaceTextOpenResult,
  type WorkspaceTextObstructedResult,
  type WorkspaceTextReadCommandResult,
} from './workspace-text-results.js';
import type {
  WorkspaceTextHostBasisKind,
  WorkspaceTextPendingCommandKind,
} from './workspace-text-authority.js';
import { materializationPreflightIssue } from './workspace-text-materialization-preflight.js';
import {
  WorkspaceTextOpenBasisResultKinds,
  workspaceTextOpenBasis,
  workspaceTextProductionHostBasis,
  type WorkspaceTextOpenBasis,
} from './workspace-text-open-basis.js';
import { readingCache } from './workspace-text-observed-reading.js';
import { completeOpenReading, openedWorkspaceTextResult } from './workspace-text-open-result.js';
import { observeWorkspaceCausalLineChanges } from './workspace-causal-line-change-observation.js';
const ISSUE_LEVEL_ERROR = RuntimeIssueLevels.Error;
const ISSUE_SOURCE_COMMAND = RuntimeIssueSources.Command;
const INCOMPLETE_OPEN = 'Text open requires a complete reading of the opened head.';
const OPEN_FAILURE_PREFIX = 'Text open failed';
const EDIT_FAILURE_PREFIX = 'Text edit failed';
const CHECKPOINT_FAILURE_PREFIX = 'Text checkpoint failed';
const EXPORT_FAILURE_PREFIX = 'Text export failed';
const READ_FAILURE_PREFIX = 'Text read failed';
const EDIT_COMMAND_INSERT = 'insert';
const EDIT_COMMAND_REPLACE = 'replace';
const EDIT_COMMAND_DELETE = 'delete';
const INITIAL_CURSOR_LINE = 0;
const DEFAULT_VIEWPORT_LINE_COUNT = 24;
const DEFAULT_BEFORE_LINES = 0;
const DEFAULT_AFTER_LINES = 0;
const DEFAULT_MAX_BYTES = 1048576;
export const WorkspaceTextEditCommandKinds = Object.freeze({
  Insert: EDIT_COMMAND_INSERT,
  Replace: EDIT_COMMAND_REPLACE,
  Delete: EDIT_COMMAND_DELETE,
} as const);

export interface WorkspaceTextOpenCommandRequest {
  readonly requestId: number;
  readonly filePath: string;
  readonly editorFile: EditorFilePort;
  readonly productionTextSession: ProductionTextSession;
  readonly atMs: number;
  readonly aperture?: ProductionTextViewportAperture;
}

export interface WorkspaceTextCommandBase {
  readonly requestId: number;
  readonly filePath: string;
  readonly bufferId: string;
  /** The head the caller observed when it chose the edit's offsets. */
  readonly basisHeadId: string;
  readonly productionTextSession: ProductionTextSession;
  readonly atMs: number;
  readonly aperture: ProductionTextViewportAperture;
  readonly cursorAfter?: TextPosition;
  readonly provenanceKind?: WorkspaceTextPendingCommandKind;
  readonly changeBasisHeadId?: string;
}

export interface WorkspaceTextInsertCommandRequest extends WorkspaceTextCommandBase {
  readonly kind: typeof EDIT_COMMAND_INSERT;
  readonly startByte: ByteOffset;
  readonly insertText: string;
}

export interface WorkspaceTextReplaceCommandRequest extends WorkspaceTextCommandBase {
  readonly kind: typeof EDIT_COMMAND_REPLACE;
  readonly startByte: ByteOffset;
  readonly endByte: ByteOffset;
  readonly insertText: string;
}

export interface WorkspaceTextDeleteCommandRequest extends WorkspaceTextCommandBase {
  readonly kind: typeof EDIT_COMMAND_DELETE;
  readonly startByte: ByteOffset;
  readonly endByte: ByteOffset;
}

export type WorkspaceTextEditCommandRequest =
  | WorkspaceTextInsertCommandRequest
  | WorkspaceTextReplaceCommandRequest
  | WorkspaceTextDeleteCommandRequest;

interface WorkspaceTextSaveCommandRequest {
  readonly requestId: number;
  readonly filePath: string;
  readonly bufferId: string;
  readonly productionTextSession: ProductionTextSession;
  readonly atMs: number;
}

export interface WorkspaceTextCheckpointCommandRequest extends WorkspaceTextSaveCommandRequest {
  readonly basisHeadId: string;
}

export interface WorkspaceTextExportCommandRequest extends WorkspaceTextSaveCommandRequest, TextWindowBasis {
  readonly priorExportReadingId?: string;
  readonly hostBasis: WorkspaceTextHostBasisKind;
  readonly hostFingerprint?: EditorFileFingerprint;
  readonly editorFile: EditorFilePort;
}

export interface WorkspaceTextReadCommandRequest extends TextWindowBasis {
  readonly requestId: number;
  readonly filePath: string;
  readonly bufferId: string;
  readonly productionTextSession: ProductionTextSession;
  readonly atMs: number;
  readonly aperture: ProductionTextViewportAperture;
}

export function createWorkspaceTextOpenCmd(
  request: WorkspaceTextOpenCommandRequest,
): Cmd<WorkspaceMsg> {
  return async () => ({
    type: WorkspaceMessageTypes.TextOpenResult,
    requestId: request.requestId,
    result: await openWorkspaceText(request),
  });
}

export function defaultWorkspaceTextAperture(): ProductionTextViewportAperture {
  return {
    cursorLine: INITIAL_CURSOR_LINE,
    viewportLineCount: DEFAULT_VIEWPORT_LINE_COUNT,
    beforeLines: DEFAULT_BEFORE_LINES,
    afterLines: DEFAULT_AFTER_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  };
}

export function workspaceTextApertureFromEditor(
  editor: Pick<EditorState, 'scrollRow'>,
  viewportLineCount: number,
): ProductionTextViewportAperture {
  return {
    ...defaultWorkspaceTextAperture(),
    cursorLine: Math.max(INITIAL_CURSOR_LINE, editor.scrollRow),
    viewportLineCount: Math.max(1, viewportLineCount),
  };
}

export function createWorkspaceTextEditCmd(
  request: WorkspaceTextEditCommandRequest,
): Cmd<WorkspaceMsg> {
  return async () => ({
    type: WorkspaceMessageTypes.TextEditResult,
    requestId: request.requestId,
    result: await editWorkspaceText(request),
  });
}

export function createWorkspaceTextCheckpointCmd(
  request: WorkspaceTextCheckpointCommandRequest,
): Cmd<WorkspaceMsg> {
  return async () => ({
    type: WorkspaceMessageTypes.TextCheckpointResult,
    requestId: request.requestId,
    result: await checkpointWorkspaceText(request),
  });
}

export function createWorkspaceTextExportCmd(
  request: WorkspaceTextExportCommandRequest,
): Cmd<WorkspaceMsg> {
  return async () => ({
    type: WorkspaceMessageTypes.TextExportResult,
    requestId: request.requestId,
    result: await exportWorkspaceText(request),
  });
}

function wholeEditorAperture(basis: TextWindowBasis, aperture = defaultWorkspaceTextAperture()): ProductionTextViewportAperture {
  const maxBytes = Math.max(aperture.maxBytes, basis.byteRange.endByte.value);
  return { ...aperture, maxBytes, wholeEditor: true };
}

/** Recovery must project the whole admitted extent before installing its cursor. */
export function createWorkspaceTextRecoveryCmd(request: WorkspaceTextReadCommandRequest): Cmd<WorkspaceMsg> {
  return createWorkspaceTextReadCmd({ ...request, aperture: wholeEditorAperture(request, request.aperture) });
}

export function createWorkspaceTextReadCmd(
  request: WorkspaceTextReadCommandRequest,
): Cmd<WorkspaceMsg> {
  return async () => ({
    type: WorkspaceMessageTypes.TextReadResult,
    requestId: request.requestId,
    result: await readWorkspaceText(request),
  });
}

export async function openWorkspaceText(
  request: WorkspaceTextOpenCommandRequest,
): Promise<WorkspaceTextOpenResult> {
  try {
    const basisResult = workspaceTextOpenBasis(request);
    if (basisResult.kind === WorkspaceTextOpenBasisResultKinds.Obstructed) {
      return obstructedOpen(request.filePath, basisResult.issue);
    }
    const basis = basisResult.basis;
    const opened = await openAnchoredBuffer(request, basis);
    if (opened.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedOpen(request.filePath, opened.obstruction.issue);
    }
    const observed = await request.productionTextSession.observeWindow({
      bufferId: opened.bufferId, ...opened.textBasis,
      aperture: wholeEditorAperture(opened.textBasis, request.aperture),
      atMs: request.atMs,
    });
    if (observed.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedOpen(request.filePath, observed.obstruction.issue);
    }
    const result = openedWorkspaceTextResult(request, basis, opened.bufferId, observed.observed.value, opened.importAnchor.headId);
    if (!completeOpenReading(result, opened.textBasis)) {
      return obstructedOpen(request.filePath, runtimeIssue(INCOMPLETE_OPEN, request.atMs));
    }
    return opened.history ? { ...result, history: opened.history } : result;
  } catch (cause) {
    return obstructedOpen(
      request.filePath,
      runtimeIssue(`${OPEN_FAILURE_PREFIX}: ${cause instanceof Error ? cause.message : String(cause)}`, request.atMs),
    );
  }
}

/**
 * Opens the file's buffer against its current bytes. The session reuses an
 * existing buffer only when its anchored import names those bytes, and
 * otherwise refuses without touching the buffer or the file.
 */
function openAnchoredBuffer(request: WorkspaceTextOpenCommandRequest, basis: WorkspaceTextOpenBasis) {
  return request.productionTextSession.openBuffer({
    bufferKey: request.filePath,
    initialText: basis.initialText,
    projectionPath: request.filePath,
    hostBasis: workspaceTextProductionHostBasis(basis),
    atMs: request.atMs,
  });
}

async function appliedEdit(
  request: WorkspaceTextEditCommandRequest,
  admitted: Extract<Awaited<ReturnType<typeof applyWorkspaceTextEdit>>, { kind: 'applied' }>['result'],
  reading: Parameters<typeof readingCache>[1],
): Promise<WorkspaceTextEditResult> {
  return {
    kind: WorkspaceTextResultKinds.Applied,
    filePath: request.filePath,
    bufferId: request.bufferId,
    receiptId: admitted.receiptId,
    textBasis: admitted.textBasis,
    causalTransition: admitted.causalTransition,
    lineChanges: await observeWorkspaceCausalLineChanges(request, admitted.textBasis.basisHeadId),
    cache: readingCache(request.bufferId, reading),
    cursorAfter: request.cursorAfter,
  };
}

async function editWorkspaceText(
  request: WorkspaceTextEditCommandRequest,
): Promise<WorkspaceTextEditResult> {
  let admission: WorkspaceTextObstructedResult['admission'];
  try {
    const edited = await applyWorkspaceTextEdit(request);
    if (edited.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedEdit(request.filePath, edited.obstruction.issue);
    }
    const { receiptId, causalTransition, textBasis } = edited.result;
    admission = { bufferId: request.bufferId, receiptId, causalTransition, textBasis, cursorAfter: request.cursorAfter };
    const observed = await request.productionTextSession.observeWindow({
      bufferId: request.bufferId, ...edited.result.textBasis,
      aperture: request.aperture,
      atMs: request.atMs,
    });
    if (observed.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedEdit(request.filePath, observed.obstruction.issue, admission);
    }
    return await appliedEdit(request, edited.result, observed.observed.value);
  } catch (cause) {
    return obstructedEdit(
      request.filePath,
      runtimeIssue(`${EDIT_FAILURE_PREFIX}: ${cause instanceof Error ? cause.message : String(cause)}`, request.atMs),
      admission,
    );
  }
}

function applyWorkspaceTextEdit(request: WorkspaceTextEditCommandRequest) {
  if (request.kind === EDIT_COMMAND_INSERT) {
    return request.productionTextSession.insertText({
      bufferId: request.bufferId,
      basisHeadId: request.basisHeadId,
      startByte: request.startByte,
      insertText: request.insertText,
      atMs: request.atMs,
    });
  }
  if (request.kind === EDIT_COMMAND_REPLACE) {
    return request.productionTextSession.replaceRange({
      bufferId: request.bufferId,
      basisHeadId: request.basisHeadId,
      startByte: request.startByte,
      endByte: request.endByte,
      insertText: request.insertText,
      atMs: request.atMs,
    });
  }
  return request.productionTextSession.deleteRange({
    bufferId: request.bufferId,
    basisHeadId: request.basisHeadId,
    startByte: request.startByte,
    endByte: request.endByte,
    atMs: request.atMs,
  });
}

async function checkpointWorkspaceText(
  request: WorkspaceTextCheckpointCommandRequest,
): Promise<WorkspaceTextCheckpointResult> {
  try {
    const checkpointed = await request.productionTextSession.checkpointBuffer({
      bufferId: request.bufferId,
      basisHeadId: request.basisHeadId,
      checkpointKind: CheckpointKinds.ManualSave,
      atMs: request.atMs,
    });
    if (checkpointed.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedCheckpoint(request.filePath, checkpointed.obstruction.issue);
    }
    return {
      kind: WorkspaceTextResultKinds.Checkpointed,
      filePath: request.filePath,
      bufferId: request.bufferId,
      checkpointId: checkpointed.result.checkpointId,
      basisHeadId: checkpointed.result.textBasis.basisHeadId,
    };
  } catch (cause) {
    return obstructedCheckpoint(
      request.filePath,
      runtimeIssue(`${CHECKPOINT_FAILURE_PREFIX}: ${cause instanceof Error ? cause.message : String(cause)}`, request.atMs),
    );
  }
}

async function exportWorkspaceText(
  request: WorkspaceTextExportCommandRequest,
): Promise<WorkspaceTextExportResult> {
  try {
    const exported = await request.productionTextSession.exportSnapshot({
      bufferId: request.bufferId,
      basisHeadId: request.basisHeadId,
      byteRange: request.byteRange,
      atMs: request.atMs,
    });
    if (exported.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedExport(request.filePath, exported.obstruction.issue);
    }
    const preflightIssue = materializationPreflightIssue(request);
    if (preflightIssue != null) {
      return obstructedExport(request.filePath, preflightIssue);
    }
    const savedLines = snapshotLines(exported.text);
    request.editorFile.saveEditorFile(request.filePath, savedLines);
    return {
      kind: WorkspaceTextResultKinds.Exported,
      filePath: request.filePath,
      bufferId: request.bufferId,
      readingId: exported.readingId,
      basisHeadId: exported.basisHeadId,
      hostFingerprint: editorFileFingerprintFromText(exported.text),
    };
  } catch (cause) {
    return obstructedExport(
      request.filePath,
      runtimeIssue(`${EXPORT_FAILURE_PREFIX}: ${cause instanceof Error ? cause.message : String(cause)}`, request.atMs),
    );
  }
}

async function readWorkspaceText(
  request: WorkspaceTextReadCommandRequest,
): Promise<WorkspaceTextReadCommandResult> {
  try {
    const observed = await request.productionTextSession.observeWindow({
      bufferId: request.bufferId,
      basisHeadId: request.basisHeadId,
      byteRange: request.byteRange,
      aperture: request.aperture,
      atMs: request.atMs,
    });
    if (observed.kind === ProductionTextSessionOutcomeKinds.Obstructed) {
      return obstructedRead(request.filePath, observed.obstruction.issue);
    }
    return {
      kind: WorkspaceTextResultKinds.Read,
      filePath: request.filePath,
      bufferId: request.bufferId,
      cache: readingCache(request.bufferId, observed.observed.value),
    };
  } catch (cause) {
    return obstructedRead(
      request.filePath,
      runtimeIssue(`${READ_FAILURE_PREFIX}: ${cause instanceof Error ? cause.message : String(cause)}`, request.atMs),
    );
  }
}

function obstructedOpen(filePath: string, issue: RuntimeIssue): WorkspaceTextOpenResult {
  return {
    kind: WorkspaceTextResultKinds.Obstructed,
    filePath,
    issue,
  };
}

function obstructedEdit(
  filePath: string,
  issue: RuntimeIssue,
  admission?: WorkspaceTextObstructedResult['admission'],
): WorkspaceTextEditResult {
  return {
    kind: WorkspaceTextResultKinds.Obstructed,
    filePath,
    issue,
    ...(admission == null ? {} : { admission }),
  };
}

function obstructedCheckpoint(filePath: string, issue: RuntimeIssue): WorkspaceTextCheckpointResult {
  return {
    kind: WorkspaceTextResultKinds.Obstructed,
    filePath,
    issue,
  };
}

function obstructedExport(filePath: string, issue: RuntimeIssue): WorkspaceTextExportResult {
  return {
    kind: WorkspaceTextResultKinds.Obstructed,
    filePath,
    issue,
  };
}

function obstructedRead(filePath: string, issue: RuntimeIssue): WorkspaceTextReadCommandResult {
  return {
    kind: WorkspaceTextResultKinds.Obstructed,
    filePath,
    issue,
  };
}

function runtimeIssue(message: string, atMs: number): RuntimeIssue {
  return {
    message,
    level: ISSUE_LEVEL_ERROR,
    source: ISSUE_SOURCE_COMMAND,
    atMs,
  };
}
