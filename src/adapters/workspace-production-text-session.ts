import { makeByteOffset } from '../domain/graph-rope-coordinates.js';
import type { ByteOffset, TextByteRange } from '../domain/graph-rope-types.js';
import {
  createProductionTextObstruction,
  ProductionTextObstructionCodes,
  ProductionTextSessionOutcomeKinds,
  type ProductionTextDeleteRequest,
  type ProductionTextCheckpointRequest,
  type ProductionTextCausalLineDiffRequest,
  type ProductionTextExportRequest,
  type ProductionTextExportOutcome,
  type ProductionTextInsertRequest,
  type ProductionTextMultiRangeRequest,
  type ProductionTextOpenRequest,
  type ProductionTextObstructionCode,
  type ProductionTextReplaceRequest,
  type ProductionTextSession,
  type ProductionTextUnheldHeadRequest,
  type ProductionTextWindowRequest,
  type ProductionTextWhyRangeRequest,
} from '../app/workspace/production-text-session.js';
import {
  JEDIT_TEXT_WINDOW_MATERIALIZATION_COMPLETENESS_COMPLETE,
  JEDIT_TEXT_WINDOW_MATERIALIZATION_SCHEMA_VERSION,
  JEDIT_TEXT_WINDOW_MATERIALIZER_VERSION,
  type JeditTextWindowMaterializationProvenance,
} from '../ports/jedit-text-window-materialization.js';
import {
  EchoTextHostOutcomeKinds,
  EchoTextHostCheckpointReasons,
  type EchoTextContractHostPort,
  type EchoTextHostApplied,
  type EchoTextHostCheckpointDeclared,
  type EchoTextHostCheckpointReason,
  type EchoTextHostObserved,
} from '../ports/echo-text-contract-host.js';
import {
  CheckpointKinds,
  type CheckpointDeclarationKind,
} from '../ports/text-authority-evidence.js';
import {
  echoTextHostBasis,
  openObstructionCode,
  productionTextImportAnchor,
  sameEchoTextHostBasis,
} from './production-text-import-anchor.js';

const UNSUPPORTED_CORRIDOR_MESSAGE =
  'The current generated Wesley compatibility corridor does not implement this operation. Ambyte migration will add it explicitly.';

const CHECKPOINT_REASONS = Object.freeze({
  [CheckpointKinds.ManualSave]: EchoTextHostCheckpointReasons.ManualSave,
  [CheckpointKinds.AutoSave]: EchoTextHostCheckpointReasons.Autosave,
} satisfies Record<CheckpointDeclarationKind, EchoTextHostCheckpointReason>);

export function createWorkspaceProductionTextSession(
  host: EchoTextContractHostPort,
): ProductionTextSession {
  return Object.freeze({
    openBuffer: (request: ProductionTextOpenRequest) => openBuffer(host, request),
    insertText: (request: ProductionTextInsertRequest) => insertText(host, request),
    replaceRange: (request: ProductionTextReplaceRequest) => applyEdit(host, request),
    deleteRange: (request: ProductionTextDeleteRequest) => deleteRange(host, request),
    multiRangeEdit: (request: ProductionTextMultiRangeRequest) => unsupportedOperation(ProductionTextObstructionCodes.Edit, request),
    checkpointBuffer: (request: ProductionTextCheckpointRequest) => declareCheckpoint(host, request),
    observeWindow: (request: ProductionTextWindowRequest) => observeWindow(host, request),
    observeUnheldHead: (request: ProductionTextUnheldHeadRequest) => observeUnheldHead(host, request),
    observeCausalLineDiff: (request: ProductionTextCausalLineDiffRequest) => unsupportedOperation(ProductionTextObstructionCodes.Query, request),
    exportSnapshot: (request: ProductionTextExportRequest) => exportSnapshot(host, request),
    explainRange: (request: ProductionTextWhyRangeRequest) => unsupportedOperation(ProductionTextObstructionCodes.WhyRange, request),
  });
}

interface TimedRequest {
  readonly atMs: number;
}

function insertText(host: EchoTextContractHostPort, request: ProductionTextInsertRequest) {
  return applyEdit(host, {
    bufferId: request.bufferId,
    basisHeadId: request.basisHeadId,
    startByte: request.startByte,
    endByte: request.startByte,
    insertText: request.insertText,
    atMs: request.atMs,
  });
}

function deleteRange(host: EchoTextContractHostPort, request: ProductionTextDeleteRequest) {
  return applyEdit(host, {
    ...request,
    insertText: '',
  });
}

async function openBuffer(host: EchoTextContractHostPort, request: ProductionTextOpenRequest) {
  const hostBasis = echoTextHostBasis(request.hostBasis);
  const outcome = await host.openBuffer({
    bufferKey: request.bufferKey,
    initialText: request.initialText,
    projectionPath: request.projectionPath ?? null,
    hostBasis,
  });
  if (outcome.kind === EchoTextHostOutcomeKinds.Obstructed) {
    return createProductionTextObstruction(openObstructionCode(outcome.code), request.atMs, outcome.message);
  }
  if (!sameEchoTextHostBasis(outcome.importAnchor.hostBasis, hostBasis)) {
    return createProductionTextObstruction(
      ProductionTextObstructionCodes.Open,
      request.atMs,
      `Echo host anchored ${request.bufferKey} to bytes other than the opened file's`,
    );
  }
  return {
    kind: ProductionTextSessionOutcomeKinds.Opened,
    ...(outcome.historyBinding && outcome.worldlineId
      ? { history: { historyBinding: outcome.historyBinding, worldlineId: outcome.worldlineId } } : {}),
    bufferId: outcome.bufferId,
    textBasis: fullTextBasis(outcome.headId, outcome.byteLength),
    importAnchor: productionTextImportAnchor(outcome.importAnchor),
  };
}

const INVALID_EXPORT = 'Echo did not confirm a complete snapshot at the requested buffer and basis.';
// The native observer allows 8 × maxBytes plus fixed overhead for serialized
// text, line records and rope support. A newline-dense snapshot measured 128
// payload bytes per source byte. Allow 256 while endByte pins the actual read.
const SNAPSHOT_BUDGET_FACTOR = 32;
const MAX_GRAPHQL_INT = 2_147_483_647;

function snapshotBudget(endByte: number) {
  return Math.min(MAX_GRAPHQL_INT, endByte * SNAPSHOT_BUDGET_FACTOR);
}

async function exportSnapshot(
  host: EchoTextContractHostPort, request: ProductionTextExportRequest,
): Promise<ProductionTextExportOutcome> {
  const code = ProductionTextObstructionCodes.Export;
  if (!host.observeSnapshot) return unsupportedOperation(code, request);
  const { bufferId, basisHeadId, byteRange, atMs } = request;
  const endByte = byteRange.endByte.value;
  if (byteRange.startByte.value !== 0 || !Number.isSafeInteger(endByte) || endByte < 0) {
    return createProductionTextObstruction(code, atMs, INVALID_EXPORT);
  }
  const maxBytes = snapshotBudget(endByte);
  const outcome = await host.observeSnapshot({ bufferId, basisHeadId, startByte: 0, endByte, maxBytes });
  if (outcome.kind === EchoTextHostOutcomeKinds.Obstructed) {
    return createProductionTextObstruction(code, atMs, outcome.message);
  }
  if (!completeSnapshot(outcome, request)) return createProductionTextObstruction(code, atMs, INVALID_EXPORT);
  return { kind: ProductionTextSessionOutcomeKinds.Exported, bufferId, basisHeadId, byteRange,
    readingId: outcome.readingId, text: outcome.text };
}

function completeSnapshot(result: EchoTextHostObserved, request: ProductionTextExportRequest) {
  return result.provenance?.kind === 'echo-issued' && Boolean(result.readingId)
    && result.bufferId === request.bufferId && result.basisHeadId === request.basisHeadId
    && result.startByte === 0 && result.endByte === request.byteRange.endByte.value
    && result.byteLength === result.endByte && new TextEncoder().encode(result.text).length === result.byteLength;
}

async function observeWindow(host: EchoTextContractHostPort, request: ProductionTextWindowRequest) {
  const startByte = request.byteRange.startByte.value;
  const endByte = Math.min(
    request.byteRange.endByte.value,
    startByte + request.aperture.maxBytes,
  );
  const outcome = await host.observeWindow({
    bufferId: request.bufferId,
    basisHeadId: request.basisHeadId,
    startByte,
    endByte,
    maxBytes: request.aperture.wholeEditor ? snapshotBudget(endByte) : request.aperture.maxBytes,
  });
  if (outcome.kind === EchoTextHostOutcomeKinds.Obstructed) {
    return createProductionTextObstruction(
      ProductionTextObstructionCodes.Query,
      request.atMs,
      outcome.message,
    );
  }
  if (outcome.bufferId !== request.bufferId) {
    return createProductionTextObstruction(ProductionTextObstructionCodes.Query, request.atMs, 'Echo returned a reading for another buffer.');
  }
  return observedWindow(outcome, request);
}

/**
 * A well-formed head (the native host decodes every head as 64 hex digits)
 * that no buffer has held. It is minted here, below the app boundary.
 */
const UNHELD_HEAD = 'ab'.repeat(32);
const PROBE_BYTES = 1;

function observeUnheldHead(host: EchoTextContractHostPort, request: ProductionTextUnheldHeadRequest) {
  return observeWindow(host, {
    bufferId: request.bufferId,
    basisHeadId: UNHELD_HEAD,
    byteRange: textByteRange(0, PROBE_BYTES),
    aperture: { cursorLine: 0, viewportLineCount: PROBE_BYTES, beforeLines: 0, afterLines: 0, maxBytes: PROBE_BYTES },
    atMs: request.atMs,
  });
}

async function declareCheckpoint(
  host: EchoTextContractHostPort,
  request: ProductionTextCheckpointRequest,
) {
  const outcome = await host.declareCheckpoint({
    bufferId: request.bufferId,
    basisHeadId: request.basisHeadId,
    reason: checkpointReason(request.checkpointKind),
  });
  if (outcome.kind === EchoTextHostOutcomeKinds.Obstructed) {
    return createProductionTextObstruction(
      ProductionTextObstructionCodes.Checkpoint,
      request.atMs,
      outcome.message,
    );
  }
  return checkpointDeclared(outcome, request.checkpointKind);
}

function checkpointDeclared(
  outcome: EchoTextHostCheckpointDeclared,
  checkpointKind: CheckpointDeclarationKind,
) {
  return {
    kind: ProductionTextSessionOutcomeKinds.Checkpointed,
    result: {
      textBasis: fullTextBasis(outcome.basisHeadId, outcome.basisByteLength),
      bufferVersion: outcome.bufferVersion,
      checkpointId: outcome.checkpointId,
      checkpointKind,
      receiptId: outcome.receiptId,
      admittedTickId: outcome.admittedTickId,
    },
  } as const;
}

function checkpointReason(checkpointKind: CheckpointDeclarationKind) {
  if (!Object.hasOwn(CHECKPOINT_REASONS, checkpointKind)) {
    throw new TypeError(`Unsupported checkpoint kind: ${String(checkpointKind)}`);
  }
  return CHECKPOINT_REASONS[checkpointKind];
}

function unsupportedOperation(code: ProductionTextObstructionCode, request: TimedRequest) {
  return Promise.resolve(createProductionTextObstruction(
    code,
    request.atMs,
    UNSUPPORTED_CORRIDOR_MESSAGE,
  ));
}

interface EditBoundaryRequest {
  readonly bufferId: string;
  readonly basisHeadId: string;
  readonly startByte: ByteOffset;
  readonly endByte: ByteOffset;
  readonly insertText: string;
  readonly atMs: number;
}

async function applyEdit(host: EchoTextContractHostPort, request: EditBoundaryRequest) {
  const outcome = await host.replaceRange({
    bufferId: request.bufferId,
    basisHeadId: request.basisHeadId,
    startByte: request.startByte.value,
    endByte: request.endByte.value,
    insertText: request.insertText,
  });
  if (outcome.kind === EchoTextHostOutcomeKinds.Obstructed) {
    return createProductionTextObstruction(
      ProductionTextObstructionCodes.Edit,
      request.atMs,
      outcome.message,
    );
  }
  return appliedEdit(outcome);
}

function appliedEdit(outcome: EchoTextHostApplied) {
  return {
    kind: ProductionTextSessionOutcomeKinds.Applied,
    result: {
      buffer: {
        bufferId: outcome.bufferId,
        bufferKey: outcome.bufferKey,
        projectionPath: outcome.projectionPath,
        createdAt: `echo-buffer:${outcome.bufferId}`,
      },
      textBasis: fullTextBasis(outcome.headId, outcome.byteLength),
      bufferVersion: outcome.bufferVersion,
      receiptId: outcome.receiptId,
      causalTransition: {
        admittedTickId: outcome.admittedTickId,
        nextHeadId: outcome.headId,
      },
    },
  } as const;
}

function observedWindow(outcome: EchoTextHostObserved, request: ProductionTextWindowRequest) {
  const byteRange = textByteRange(outcome.startByte, outcome.endByte);
  return {
    kind: ProductionTextSessionOutcomeKinds.Observed,
    observed: {
      value: observedWindowValue(outcome, request, byteRange),
      evidence: {
        readingId: outcome.readingId,
      },
    },
  } as const;
}

function windowProjection(outcome: EchoTextHostObserved) {
  return {
    basisHeadId: outcome.basisHeadId,
    basis: {
      worldlineId: outcome.worldlineId,
      headId: outcome.basisHeadId,
      rootNodeId: outcome.rootNodeId ?? '',
      byteLength: outcome.byteLength,
      lineCount: outcome.lineCount,
    },
    byteRange: {
      startByte: outcome.startByte,
      endByte: outcome.endByte,
    },
    text: outcome.text,
    support: outcome.support.map((support) => ({
      leafId: support.leafId,
      blobId: support.blobId,
      contentHash: support.contentHash,
      byteRange: {
        startByte: support.startByte,
        endByte: support.endByte,
      },
    })),
  };
}

function windowMaterialization(
  outcome: EchoTextHostObserved,
  byteRange: TextByteRange,
): JeditTextWindowMaterializationProvenance {
  return {
    key: {
      schemaVersion: JEDIT_TEXT_WINDOW_MATERIALIZATION_SCHEMA_VERSION,
      materializerVersion: JEDIT_TEXT_WINDOW_MATERIALIZER_VERSION,
      basis: {
        worldlineId: outcome.worldlineId,
        headId: outcome.basisHeadId,
        requestFrontierRef: `${outcome.worldlineId}:${outcome.resolvedWorldlineTick}`,
      },
      coverage: byteRange,
      observerPlanId: outcome.observerPlanId,
      policyDigest: outcome.packageArtifactHash,
      coordinateDigest: outcome.commitHash,
      cacheKeyDigest: outcome.readingId,
    },
    completeness: JEDIT_TEXT_WINDOW_MATERIALIZATION_COMPLETENESS_COMPLETE,
    materializedProjectionBytes: new TextEncoder().encode(outcome.text).length,
    ...(outcome.provenance?.kind === 'echo-issued' ? {} : { identitySource: 'host-local' as const }),
    authorityClockLabel: String(outcome.resolvedWorldlineTick),
  };
}

function observedWindowValue(
  outcome: EchoTextHostObserved,
  request: ProductionTextWindowRequest,
  byteRange: TextByteRange,
) {
  const startLine = outcome.lines[0]?.lineNumber ?? request.aperture.cursorLine;
  return {
    readingId: outcome.readingId,
    textBasis: {
      basisHeadId: outcome.basisHeadId,
      byteRange,
    },
    projection: windowProjection(outcome),
    materialization: windowMaterialization(outcome, byteRange),
    lines: outcome.lines,
    byteLength: outcome.endByte - outcome.startByte,
    lineCount: outcome.lines.length,
    startLine,
    totalLineCount: outcome.lineCount,
    hasMoreBefore: outcome.startByte > 0,
    hasMoreAfter: outcome.endByte < outcome.byteLength,
    cursorLine: request.aperture.cursorLine,
    viewportLineCount: request.aperture.viewportLineCount,
    truncated: outcome.startByte > request.byteRange.startByte.value
      || outcome.endByte < request.byteRange.endByte.value,
  };
}

function fullTextBasis(headId: string, byteLength: number) {
  return {
    basisHeadId: headId,
    byteRange: textByteRange(0, byteLength),
  };
}

function textByteRange(startByte: number, endByte: number): TextByteRange {
  return {
    startByte: requiredByteOffset(startByte),
    endByte: requiredByteOffset(endByte),
  };
}

function requiredByteOffset(value: number): ByteOffset {
  const result = makeByteOffset(value);
  if (!result.ok) {
    throw new InvalidEchoTextEvidenceError(value);
  }
  return result.value;
}

class InvalidEchoTextEvidenceError extends Error {
  public constructor(value: number) {
    super(`Echo returned an invalid UTF-8 byte offset: ${value}`);
    this.name = 'InvalidEchoTextEvidenceError';
  }
}
