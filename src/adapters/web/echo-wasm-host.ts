import { EchoRefusalIssuers, type EchoRefusalIssuer } from '../../ports/echo-receipt-log.js';
import {
  EchoTextHostOutcomeKinds,
  EchoTextHostBasisKinds,
  EchoTextHostReopenObstructionCodes,
  type EchoTextContractHostPort,
  type EchoTextHostApplied,
  type EchoTextHostImportAnchor,
  type EchoTextHostObstructed,
  type EchoTextHostOpenOutcome,
  type EchoTextHostOpenRequest,
  type EchoTextHostRefreshRequest,
  type EchoTextHostReplaceOutcome,
  type EchoTextHostReplaceRequest,
  type EchoTextHostObserveOutcome,
  type EchoTextHostObserveRequest,
  type EchoTextHostCheckpointOutcome,
  type EchoTextHostCheckpointRequest,
} from '../../ports/echo-text-contract-host.js';
import {
  EchoEditRefusalKinds,
  type EchoEditApi,
  type EchoEditBasis,
  type EchoEditCommitted,
  type EchoEditRefusal,
  type EchoEditRefusalKind,
  type EchoEditView,
} from '../../ports/echo-edit-api.js';
import { computeLines, decoder, encoder, windowRefusal, isCharBoundary } from './web-text-window.js';

const MAX_WHOLE_NUMBER = 4294967295;
const HOST_LOCAL_PREFIX = 'host-local:';
const HOST_LOCAL_PROVENANCE = Object.freeze({ kind: 'host-local', echoIssued: false } as const);
const HEAD_SEPARATOR = '@';
const LINE_BREAK = '\n';

const REFUSAL_CODES: Readonly<Record<EchoEditRefusalKind, string>> = Object.freeze({
  [EchoEditRefusalKinds.StaleBasis]: 'stale-basis',
  [EchoEditRefusalKinds.UnknownBasis]: 'unknown-basis',
  [EchoEditRefusalKinds.BadRange]: 'invalid-request',
  [EchoEditRefusalKinds.TooLarge]: 'too-large',
  [EchoEditRefusalKinds.Echo]: 'echo-refused',
});

interface EchoBuffer {
  readonly handle: number;
  readonly bufferId: string;
  readonly bufferKey: string;
  readonly projectionPath: string | null;
  importAnchor: EchoTextHostImportAnchor;
  basis: EchoEditBasis;
  version: number;
  byteLength: number;
  lineCount: number;
}

interface EchoSession {
  readonly api: EchoEditApi;
  readonly byId: Map<string, EchoBuffer>;
  readonly idByKey: Map<string, string>;
  readonly onBufferChanged?: (projectionPath: string | null, text: string) => void;
  current: EchoBuffer | undefined;
  nextSeq: number;
}

const headIdOf = (basis: EchoEditBasis): string => `${basis.digest}${HEAD_SEPARATOR}${basis.worldlineTick}`;

/** An Echo refusal, or one the host made itself while reading Echo's answer. */
type EchoReadRefusal = EchoEditRefusal & { readonly issuer?: EchoRefusalIssuer };

/** A refusal the host adapter makes itself unless the caller says Echo made it. */
function obstructed(code: string, message: string, issuer: EchoRefusalIssuer = EchoRefusalIssuers.Host): EchoTextHostObstructed {
  return { kind: EchoTextHostOutcomeKinds.Obstructed, code, message, issuer };
}

function refusalOutcome(refusal: EchoReadRefusal): EchoTextHostObstructed {
  return obstructed(REFUSAL_CODES[refusal.kind], refusal.message, refusal.issuer ?? EchoRefusalIssuers.Echo);
}

function readAll(session: EchoSession, buffer: EchoEditBufferRef): EchoEditView | EchoReadRefusal {
  const read = session.api.edit_read(buffer.handle, 0, MAX_WHOLE_NUMBER);
  if (!read.ok) return read.refusal;
  // A capped read is partial text; never report it as the whole buffer.
  if (read.view.truncated) {
    return {
      kind: EchoEditRefusalKinds.TooLarge,
      message: 'Echo returned a truncated read; the host will not report partial text as whole',
      issuer: EchoRefusalIssuers.Host,
    };
  }
  return read.view;
}

type EchoEditBufferRef = Pick<EchoBuffer, 'handle'>;

function isView(value: EchoEditView | EchoReadRefusal): value is EchoEditView {
  return 'basis' in value;
}

function evidence(buffer: EchoBuffer) {
  return {
    bufferId: buffer.bufferId,
    bufferKey: buffer.bufferKey,
    projectionPath: buffer.projectionPath,
    headId: headIdOf(buffer.basis),
    rootNodeId: null,
    byteLength: buffer.byteLength,
    lineCount: buffer.lineCount,
    bufferVersion: buffer.version,
  };
}

function sync(buffer: EchoBuffer, view: EchoEditView): void {
  buffer.basis = view.basis;
  buffer.byteLength = view.totalLen;
  buffer.lineCount = view.text.split(LINE_BREAK).length;
}

function sameFile(a: EchoTextHostImportAnchor['hostBasis'], b: EchoTextHostImportAnchor['hostBasis']): boolean {
  if (a.kind === EchoTextHostBasisKinds.File && b.kind === EchoTextHostBasisKinds.File) {
    return a.sha256 === b.sha256 && a.byteLength === b.byteLength;
  }
  return a.kind === b.kind;
}

function reopen(buffer: EchoBuffer, request: EchoTextHostOpenRequest): EchoTextHostOpenOutcome {
  if (buffer.projectionPath !== request.projectionPath) {
    return obstructed('invalid-request', `${request.bufferKey} was imported from another projection path`);
  }
  if (sameFile(buffer.importAnchor.hostBasis, request.hostBasis)) {
    return { kind: EchoTextHostOutcomeKinds.Opened, ...evidence(buffer), importAnchor: buffer.importAnchor };
  }
  const edited = headIdOf(buffer.basis) !== buffer.importAnchor.headId;
  return obstructed(
    edited
      ? EchoTextHostReopenObstructionCodes.FileAndBufferChangedSinceImport
      : EchoTextHostReopenObstructionCodes.FileChangedSinceImport,
    `${request.bufferKey} changed since it was imported; the buffer was kept`,
  );
}

function openBuffer(session: EchoSession, request: EchoTextHostOpenRequest): EchoTextHostOpenOutcome {
  const existingId = session.idByKey.get(request.bufferKey);
  const existing = existingId === undefined ? undefined : session.byId.get(existingId);
  if (existing) return reopen(existing, request);
  const handle = session.api.edit_open(request.initialText);
  const view = readAll(session, { handle });
  if (!isView(view)) return refusalOutcome(view);
  session.nextSeq += 1;
  const buffer: EchoBuffer = {
    handle,
    bufferId: `echo-buf-${session.nextSeq}`,
    bufferKey: request.bufferKey,
    projectionPath: request.projectionPath,
    importAnchor: { headId: headIdOf(view.basis), hostBasis: request.hostBasis },
    basis: view.basis,
    version: 1,
    byteLength: view.totalLen,
    lineCount: 1,
  };
  sync(buffer, view);
  session.byId.set(buffer.bufferId, buffer);
  session.idByKey.set(buffer.bufferKey, buffer.bufferId);
  session.current = buffer;
  return { kind: EchoTextHostOutcomeKinds.Opened, ...evidence(buffer), importAnchor: buffer.importAnchor };
}

function applied(buffer: EchoBuffer, committed: EchoEditCommitted): EchoTextHostApplied {
  return {
    kind: EchoTextHostOutcomeKinds.Applied,
    ...evidence(buffer),
    receiptId: committed.receipt.commitId,
    admittedTickId: `echo-tick-${committed.receipt.worldlineTickAfter}`,
  };
}

/** Echo already committed the edit, so a failed read-back must not turn the receipt into a refusal. */
function readAfterCommit(session: EchoSession, buffer: EchoBuffer): EchoEditView | undefined {
  try {
    const view = readAll(session, buffer);
    return isView(view) ? view : undefined;
  } catch {
    return undefined;
  }
}

function refreshBuffer(session: EchoSession, request: EchoTextHostRefreshRequest): EchoTextHostOpenOutcome | EchoTextHostApplied {
  const id = session.idByKey.get(request.bufferKey);
  const buffer = id === undefined ? undefined : session.byId.get(id);
  if (!buffer && request.expectedHeadId === undefined) return openBuffer(session, request);
  if (!buffer || buffer.projectionPath !== request.projectionPath) {
    return obstructed('invalid-request', 'Cannot import over an unrelated buffer');
  }
  return refreshExisting(session, buffer, request);
}

function refreshExisting(session: EchoSession, buffer: EchoBuffer, request: EchoTextHostRefreshRequest) {
  const expected = request.expectedHeadId ?? buffer.importAnchor.headId;
  if (headIdOf(buffer.basis) !== expected) return obstructed('stale-basis', 'The buffer changed before import');
  if (expected === buffer.importAnchor.headId && sameFile(buffer.importAnchor.hostBasis, request.hostBasis)) {
    return reopen(buffer, request);
  }
  return replaceRange(session, {
    bufferId: buffer.bufferId, basisHeadId: expected, startByte: 0,
    endByte: buffer.byteLength, insertText: request.initialText,
  }, request.hostBasis);
}

function replaceRange(
  session: EchoSession,
  request: EchoTextHostReplaceRequest,
  imported?: EchoTextHostImportAnchor['hostBasis'],
): EchoTextHostReplaceOutcome {
  const buffer = session.byId.get(request.bufferId);
  if (!buffer) return obstructed('missing-buffer', `Unknown buffer ${request.bufferId}`);
  // The request names the head the caller observed. The host proposes only when that is the head it
  // holds from Echo, and Echo compares the basis again at admission. Echo's result carries the next
  // basis; the page never reuses the one it sent.
  const held = headIdOf(buffer.basis);
  if (request.basisHeadId !== held) {
    return obstructed('stale-basis', `Requested head ${request.basisHeadId} is not Echo's current head ${held}`);
  }
  const result = session.api.edit_propose(buffer.handle, buffer.basis, request.startByte, request.endByte, request.insertText);
  if (!result.ok) {
    return refusalOutcome(result.refusal);
  }
  buffer.version += 1;
  buffer.basis = result.committed.basisAfter;
  // Keep the committed length even if the read-back below fails; a success replaces it with Echo's total.
  buffer.byteLength = buffer.byteLength - (result.committed.end - result.committed.start) + result.committed.inserted;
  if (imported) buffer.importAnchor = { headId: headIdOf(buffer.basis), hostBasis: imported };
  const view = readAfterCommit(session, buffer);
  if (view !== undefined) {
    sync(buffer, view);
    try {
      if (!imported) session.onBufferChanged?.(buffer.projectionPath, view.text);
    } catch {
      // Echo has committed. A listener failure cannot turn this receipt into a refusal.
    }
  }
  return applied(buffer, result.committed);
}

function observeWindow(session: EchoSession, request: EchoTextHostObserveRequest): EchoTextHostObserveOutcome {
  const buffer = session.byId.get(request.bufferId);
  if (!buffer) return obstructed('missing-buffer', `Unknown buffer ${request.bufferId}`);
  const view = readAll(session, buffer);
  if (!isView(view)) return refusalOutcome(view);
  sync(buffer, view);
  const head = headIdOf(view.basis);
  if (request.basisHeadId !== head) {
    return obstructed('stale-basis', `Requested head ${request.basisHeadId} is not Echo's current head ${head}`);
  }
  const bytes = encoder.encode(view.text);
  const boundedEnd = Math.min(request.endByte, request.startByte + request.maxBytes);
  const refused = windowRefusal(bytes, request.startByte, request.endByte, boundedEnd);
  if (refused) return refused;
  let endByte = boundedEnd;
  while (endByte > request.startByte && !isCharBoundary(bytes, endByte)) endByte -= 1;
  return {
    kind: EchoTextHostOutcomeKinds.Observed,
    // Echo's edit read returns only the text and its {digest, tick} basis. It issues no worldline,
    // reading, observer or policy identity, so the host labels these as its own and per buffer.
    provenance: HOST_LOCAL_PROVENANCE,
    worldlineId: `${HOST_LOCAL_PREFIX}worldline:${buffer.bufferId}`,
    readingId: `${HOST_LOCAL_PREFIX}reading:${buffer.bufferId}@${view.basis.worldlineTick}`,
    observerPlanId: `${HOST_LOCAL_PREFIX}observer:echo-edit-read`,
    packageArtifactHash: `${HOST_LOCAL_PREFIX}policy:unavailable`,
    bufferId: buffer.bufferId,
    basisHeadId: head,
    rootNodeId: null,
    byteLength: bytes.byteLength,
    lineCount: buffer.lineCount,
    startByte: request.startByte,
    endByte,
    text: decoder.decode(bytes.subarray(request.startByte, endByte)),
    lines: computeLines(bytes, request.startByte, endByte),
    support: [],
    resolvedWorldlineTick: view.basis.worldlineTick,
    commitHash: `${HOST_LOCAL_PREFIX}head:${head}`,
  };
}

function declareCheckpoint(session: EchoSession, request: EchoTextHostCheckpointRequest): EchoTextHostCheckpointOutcome {
  const buffer = session.byId.get(request.bufferId);
  if (!buffer) return obstructed('missing-buffer', `Unknown buffer ${request.bufferId}`);
  return obstructed(
    'checkpoint-unsupported',
    'Echo in the browser has no checkpoint operation yet; the edit stays committed in memory only',
  );
}

/** Echo's export throws for a closed handle or oversized text; surface that as an obstruction, never an exception. */
function guarded<T>(run: () => T | EchoTextHostObstructed): T | EchoTextHostObstructed {
  try {
    return run();
  } catch (error) {
    return obstructed(REFUSAL_CODES[EchoEditRefusalKinds.Echo], error instanceof Error ? error.message : String(error), EchoRefusalIssuers.Echo);
  }
}

export function createEchoWasmHost(
  api: EchoEditApi,
  onBufferChanged?: (projectionPath: string | null, text: string) => void,
): EchoTextContractHostPort {
  const session: EchoSession = {
    api,
    byId: new Map<string, EchoBuffer>(),
    idByKey: new Map<string, string>(),
    onBufferChanged,
    current: undefined,
    nextSeq: 0,
  };
  return {
    refreshBuffer: async (request) => guarded(() => refreshBuffer(session, request)),
    openBuffer: async (request) => guarded(() => openBuffer(session, request)),
    replaceRange: async (request) => guarded(() => replaceRange(session, request)),
    declareCheckpoint: async (request) => declareCheckpoint(session, request),
    observeWindow: async (request) => guarded(() => observeWindow(session, request)),
  };
}
