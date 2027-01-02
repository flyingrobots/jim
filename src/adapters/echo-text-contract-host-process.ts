import { EchoRefusalIssuers } from '../ports/echo-receipt-log.js';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import {
  EchoTextHostAdapterObstructionCodes,
  EchoTextHostBasisKinds,
  EchoTextHostOutcomeKinds,
  EchoTextHostCheckpointReasons,
  EchoTextHostRequestKinds,
  type EchoTextContractHostPort,
  type EchoTextHostCheckpointOutcome,
  type EchoTextHostCheckpointRequest,
  type EchoTextHostObserveOutcome,
  type EchoTextHostObserveRequest,
  type EchoTextHostOpenOutcome,
  type EchoTextHostOpenRequest,
  type EchoTextHostReplaceOutcome,
  type EchoTextHostReplaceRequest,
} from '../ports/echo-text-contract-host.js';
import {
  EchoBoundedReadOutcomeKinds,
  EchoBoundedReadInvalidRequestCode,
  EchoBoundedReadRequestKinds,
  isEchoBoundedReadBudget,
  type EchoBoundedReadHostPort,
  type EchoBoundedReadObstructed,
  type EchoBoundedReadOpenRequest,
  type EchoBoundedReadClosed,
  type EchoBoundedReadOpened,
  type EchoBoundedReadSessionRequest,
  type EchoBoundedReadOutcomeRequest,
  type EchoBoundedReadSettled,
  type EchoBoundedReadSubmitRequest,
} from '../ports/echo-bounded-read-host.js';
import {
  WireBoundedReadClosedSchema,
  WireBoundedReadOpenedSchema,
  WireBoundedReadSettledSchema,
} from './echo-bounded-read-wire.js';

import { HistoryId, HistoryPageWire, HistoryClosedWire, historyAdapter } from './echo-history-wire.js';
import { nativeRefusalIssuer } from './echo-native-refusal-issuer.js';

const HOST_BINARY_ENV = 'JEDIT_ECHO_HOST_BIN';
const HOST_WAL_DIRECTORY_ENV = 'JEDIT_ECHO_WAL_DIR';
const DEFAULT_HOST_BINARY = 'native/jedit-echo-host/target/debug/jedit-echo-host';
const HOST_UNAVAILABLE_CODE = EchoTextHostAdapterObstructionCodes.Unavailable;
const HOST_PROTOCOL_CODE = EchoTextHostAdapterObstructionCodes.Protocol;
const STDERR_LIMIT = 8192;
/** The id of an answer the host could not correlate; the adapter's ids start at 1. */
const UNCORRELATED_REQUEST_ID = 0;

const BufferEvidenceSchema = z.object({
  bufferId: z.string().min(1),
  bufferKey: z.string().min(1),
  projectionPath: z.string().nullable(),
  headId: z.string().min(1),
  rootNodeId: z.string().nullable(),
  byteLength: z.number().int().nonnegative(),
  lineCount: z.number().int().positive(),
  bufferVersion: z.number().int().nonnegative(),
});

const HexDigest = z.string().regex(/^[0-9a-f]{64}$/u);

const HostBasisSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal(EchoTextHostBasisKinds.File),
    sha256: HexDigest,
    byteLength: z.number().int().nonnegative(),
  }),
  z.object({ kind: z.literal(EchoTextHostBasisKinds.Missing) }),
]);

const WireOpenedSchema = BufferEvidenceSchema.extend({
  kind: z.literal(EchoTextHostOutcomeKinds.Opened),
  requestId: z.number().int().nonnegative(),
  historyBinding: HistoryId.optional(),
  worldlineId: HistoryId.optional(),
  importAnchor: z.object({
    headId: z.string().min(1),
    hostBasis: HostBasisSchema,
  }),
  receiptId: z.string().min(1).optional(),
  admittedTickId: z.string().min(1).optional(),
}).refine((opened) => (opened.historyBinding === undefined) === (opened.worldlineId === undefined));

const WireAppliedSchema = BufferEvidenceSchema.extend({
  kind: z.literal(EchoTextHostOutcomeKinds.Applied),
  packageSha256: HexDigest,
  commitId: HexDigest,
  requestId: z.number().int().nonnegative(),
  receiptId: z.string().min(1),
  admittedTickId: z.string().min(1),
});

const CheckpointReasonSchema = z.union([
  z.literal(EchoTextHostCheckpointReasons.ManualSave),
  z.literal(EchoTextHostCheckpointReasons.Autosave),
  z.literal(EchoTextHostCheckpointReasons.RetentionBoundary),
  z.literal(EchoTextHostCheckpointReasons.Export),
  z.literal(EchoTextHostCheckpointReasons.Import),
]);

const WireCheckpointDeclaredSchema = BufferEvidenceSchema.extend({
  kind: z.literal(EchoTextHostOutcomeKinds.CheckpointDeclared),
  requestId: z.number().int().nonnegative(),
  checkpointId: z.string().min(1),
  basisHeadId: z.string().min(1),
  basisByteLength: z.number().int().nonnegative(),
  reason: CheckpointReasonSchema,
  receiptId: z.string().min(1),
  admittedTickId: z.string().min(1),
});

const WindowLineSchema = z.object({
  lineNumber: z.number().int().nonnegative(),
  startByte: z.number().int().nonnegative(),
  endByte: z.number().int().nonnegative(),
  text: z.string(),
});

const WindowSupportSchema = z.object({
  leafId: z.string().min(1),
  blobId: z.string().min(1),
  contentHash: z.string().min(1),
  startByte: z.number().int().nonnegative(),
  endByte: z.number().int().nonnegative(),
});

const WireObservedSchema = z.object({
  kind: z.literal(EchoTextHostOutcomeKinds.Observed),
  requestId: z.number().int().nonnegative(),
  worldlineId: z.string().min(1),
  readingId: z.string().min(1),
  observerPlanId: z.string().min(1),
  packageArtifactHash: z.string().min(1),
  bufferId: z.string().min(1),
  basisHeadId: z.string().min(1),
  rootNodeId: z.string().nullable(),
  byteLength: z.number().int().nonnegative(),
  lineCount: z.number().int().positive(),
  startByte: z.number().int().nonnegative(),
  endByte: z.number().int().nonnegative(),
  text: z.string(),
  lines: z.array(WindowLineSchema),
  support: z.array(WindowSupportSchema),
  resolvedWorldlineTick: z.number().int().nonnegative(),
  commitHash: z.string().min(1),
  stateRoot: HexDigest,
});

const WireObstructedSchema = z.object({
  kind: z.literal(EchoTextHostOutcomeKinds.Obstructed),
  requestId: z.number().int().nonnegative(),
  code: z.string().min(1),
  message: z.string().min(1),
});

const WireResponseSchema = z.discriminatedUnion('kind', [
  WireOpenedSchema,
  WireAppliedSchema,
  WireCheckpointDeclaredSchema,
  WireObservedSchema,
  WireBoundedReadOpenedSchema,
  WireBoundedReadSettledSchema,
  WireBoundedReadClosedSchema,
  HistoryPageWire,
  HistoryClosedWire,
  WireObstructedSchema,
]);

type WireResponse = z.infer<typeof WireResponseSchema>;

const CorrelationSchema = z.object({ requestId: z.number().int().nonnegative() });

interface PendingRequest {
  readonly resolve: (response: WireResponse) => void;
}

export interface EchoTextContractHostProcessOptions {
  readonly binaryPath?: string;
  readonly cwd?: string;
  readonly walDirectory?: string;
}

class EchoTextContractHostProcess implements EchoTextContractHostPort, EchoBoundedReadHostPort {
  readonly history = historyAdapter((request) => this.#send(request));
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #pending = new Map<number, PendingRequest>();
  #nextRequestId = 1;
  #terminalError: string | null = null;
  #stderr = '';

  constructor(options: EchoTextContractHostProcessOptions) {
    const cwd = options.cwd ?? process.cwd();
    const binaryPath = options.binaryPath
      ?? process.env[HOST_BINARY_ENV]
      ?? path.resolve(cwd, DEFAULT_HOST_BINARY);
    this.#child = spawn(binaryPath, [], {
      cwd,
      env: {
        ...process.env,
        ...(options.walDirectory == null
          ? {}
          : { [HOST_WAL_DIRECTORY_ENV]: options.walDirectory }),
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    createInterface({ input: this.#child.stdout }).on('line', (line) => this.#receive(line));
    this.#child.stderr.setEncoding('utf8');
    this.#child.stderr.on('data', (chunk: string) => {
      this.#stderr = `${this.#stderr}${chunk}`.slice(-STDERR_LIMIT);
    });
    this.#child.stdin.on('error', (error) => this.#fail(error.message));
    this.#child.on('error', (error) => this.#fail(`Echo host process failed: ${error.message}`));
    this.#child.on('exit', (code, signal) => {
      const detail = this.#stderr.trim();
      this.#fail(
        `Echo host exited (code=${String(code)}, signal=${String(signal)})${detail.length === 0 ? '' : `: ${detail}`}`,
      );
    });
    const killHost = () => this.#child.kill();
    process.once('exit', killHost);
    this.#child.once('close', () => process.off('exit', killHost));
  }

  async openBuffer(request: EchoTextHostOpenRequest): Promise<EchoTextHostOpenOutcome> {
    const response = await this.#send({ kind: EchoTextHostRequestKinds.Open, ...request });
    if (response.kind === EchoTextHostOutcomeKinds.Opened) {
      const { requestId: _requestId, ...outcome } = response;
      return outcome;
    }
    return response.kind === EchoTextHostOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction('Echo host returned the wrong outcome for openBuffer');
  }

  async replaceRange(request: EchoTextHostReplaceRequest): Promise<EchoTextHostReplaceOutcome> {
    const response = await this.#send({ kind: EchoTextHostRequestKinds.Replace, ...request });
    if (response.kind === EchoTextHostOutcomeKinds.Applied) {
      const { requestId: _requestId, ...outcome } = response;
      return outcome;
    }
    return response.kind === EchoTextHostOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction('Echo host returned the wrong outcome for replaceRange');
  }

  async declareCheckpoint(
    request: EchoTextHostCheckpointRequest,
  ): Promise<EchoTextHostCheckpointOutcome> {
    const response = await this.#send({
      kind: EchoTextHostRequestKinds.DeclareCheckpoint,
      ...request,
    });
    if (response.kind === EchoTextHostOutcomeKinds.CheckpointDeclared) {
      const { requestId: _requestId, ...outcome } = response;
      return outcome;
    }
    return response.kind === EchoTextHostOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction('Echo host returned the wrong outcome for declareCheckpoint');
  }

  observeSnapshot(request: EchoTextHostObserveRequest): Promise<EchoTextHostObserveOutcome> {
    return this.observeWindow(request);
  }

  async observeWindow(request: EchoTextHostObserveRequest): Promise<EchoTextHostObserveOutcome> {
    const response = await this.#send({ kind: EchoTextHostRequestKinds.Observe, ...request });
    if (response.kind === EchoTextHostOutcomeKinds.Observed) {
      const { requestId: _requestId, ...outcome } = response;
      return { ...outcome, provenance: { kind: 'echo-issued' } };
    }
    return response.kind === EchoTextHostOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction('Echo host returned the wrong outcome for observeWindow');
  }

  async openBoundedRead(
    request: EchoBoundedReadOpenRequest,
  ): Promise<EchoBoundedReadOpened | EchoBoundedReadObstructed> {
    const response = await this.#send({ kind: EchoBoundedReadRequestKinds.Open, ...request });
    if (response.kind === EchoBoundedReadOutcomeKinds.Opened) {
      const { requestId: _requestId, ...outcome } = response;
      return outcome;
    }
    return response.kind === EchoBoundedReadOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction('Echo host returned the wrong outcome for openBoundedRead');
  }

  async submitBoundedReads(
    request: EchoBoundedReadSubmitRequest,
  ): Promise<EchoBoundedReadSettled | EchoBoundedReadObstructed> {
    if (!request.reads.every((read) => isEchoBoundedReadBudget(read.budget))) {
      return {
        kind: EchoBoundedReadOutcomeKinds.Obstructed,
        code: EchoBoundedReadInvalidRequestCode,
        message: 'a semantic budget must be a non-negative safe integer',
      };
    }
    return this.#settled(
      await this.#send({ kind: EchoBoundedReadRequestKinds.Submit, ...request }),
      'submitBoundedReads',
    );
  }

  async tickBoundedRead(
    request: EchoBoundedReadSessionRequest,
  ): Promise<EchoBoundedReadSettled | EchoBoundedReadObstructed> {
    return this.#settled(
      await this.#send({ kind: EchoBoundedReadRequestKinds.Tick, ...request }),
      'tickBoundedRead',
    );
  }

  async closeBoundedRead(
    request: EchoBoundedReadSessionRequest,
  ): Promise<EchoBoundedReadClosed | EchoBoundedReadObstructed> {
    const response = await this.#send({ kind: EchoBoundedReadRequestKinds.Close, ...request });
    if (response.kind === EchoBoundedReadOutcomeKinds.Closed) {
      const { requestId: _requestId, ...outcome } = response;
      return outcome;
    }
    return response.kind === EchoBoundedReadOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction('Echo host returned the wrong outcome for closeBoundedRead');
  }

  async boundedReadOutcome(
    request: EchoBoundedReadOutcomeRequest,
  ): Promise<EchoBoundedReadSettled | EchoBoundedReadObstructed> {
    return this.#settled(
      await this.#send({ kind: EchoBoundedReadRequestKinds.Outcome, ...request }),
      'boundedReadOutcome',
    );
  }

  #settled(
    response: WireResponse,
    operation: string,
  ): EchoBoundedReadSettled | EchoBoundedReadObstructed {
    if (response.kind === EchoBoundedReadOutcomeKinds.Settled) {
      const { requestId: _requestId, ...outcome } = response;
      return outcome;
    }
    return response.kind === EchoBoundedReadOutcomeKinds.Obstructed
      ? withoutRequestId(response)
      : protocolObstruction(`Echo host returned the wrong outcome for ${operation}`);
  }

  async close(): Promise<void> {
    if (this.#child.exitCode != null || this.#child.signalCode != null) {
      return;
    }
    await new Promise<void>((resolve) => {
      // A single-frame run can finish before spawn succeeds or fails.
      // Failed spawns emit error and close, but no exit.
      this.#child.once('close', () => resolve());
      if (this.#child.stdin.writable) this.#child.stdin.end();
    });
  }

  #send(request: object): Promise<WireResponse> {
    const requestId = this.#nextRequestId;
    this.#nextRequestId += 1;
    if (this.#terminalError != null) {
      return Promise.resolve(wireObstruction(requestId, HOST_UNAVAILABLE_CODE, this.#terminalError));
    }
    return new Promise((resolve) => {
      this.#pending.set(requestId, { resolve });
      this.#child.stdin.write(`${JSON.stringify({ requestId, ...request })}\n`, (error) => {
        if (error != null) {
          this.#fail(error.message);
        }
      });
    });
  }

  #receive(line: string): void {
    let json;
    try {
      json = JSON.parse(line);
    } catch (cause) {
      this.#fail(`Echo host emitted invalid JSON: ${cause instanceof Error ? cause.message : String(cause)}`);
      return;
    }
    const parsed = WireResponseSchema.safeParse(json);
    if (!parsed.success) {
      // A response that names a pending request fails that request only; the
      // process keeps serving. Anything else cannot be correlated.
      const named = CorrelationSchema.safeParse(json);
      if (named.success && this.#pending.has(named.data.requestId)) {
        this.#resolveObstructed(
          named.data.requestId,
          HOST_PROTOCOL_CODE,
          `Echo host emitted an invalid response: ${parsed.error.message}`,
        );
        return;
      }
      this.#fail(`Echo host emitted an invalid response: ${parsed.error.message}`);
      return;
    }
    if (this.#resolveUncorrelated(parsed.data)) {
      return;
    }
    const pending = this.#pending.get(parsed.data.requestId);
    if (pending == null) {
      this.#fail(`Echo host emitted an uncorrelated response ${parsed.data.requestId}`);
      return;
    }
    this.#pending.delete(parsed.data.requestId);
    pending.resolve(parsed.data);
  }

  /**
   * The host answers lines in order, so an error it could not correlate (a
   * line that broke the wire contract) belongs to the oldest pending request.
   */
  #resolveUncorrelated(response: WireResponse): boolean {
    if (response.requestId !== UNCORRELATED_REQUEST_ID || response.kind !== EchoTextHostOutcomeKinds.Obstructed) {
      return false;
    }
    const oldest = this.#pending.keys().next();
    if (oldest.done === true) {
      return false;
    }
    this.#resolveObstructed(oldest.value, response.code, response.message);
    return true;
  }

  #resolveObstructed(requestId: number, code: string, message: string): void {
    const pending = this.#pending.get(requestId);
    if (pending == null) {
      return;
    }
    this.#pending.delete(requestId);
    pending.resolve(wireObstruction(requestId, code, message));
  }

  #fail(message: string): void {
    if (this.#terminalError == null) {
      this.#terminalError = message;
    }
    for (const requestId of [...this.#pending.keys()]) {
      this.#resolveObstructed(requestId, HOST_UNAVAILABLE_CODE, this.#terminalError);
    }
  }
}

export function createEchoTextContractHostProcess(
  options: EchoTextContractHostProcessOptions = {},
): EchoTextContractHostPort {
  return new EchoTextContractHostProcess(options);
}

/** The same host process, through its bounded-read capability. */
export function createEchoBoundedReadHostProcess(
  options: EchoTextContractHostProcessOptions = {},
): EchoBoundedReadHostPort & { close(): Promise<void> } {
  return new EchoTextContractHostProcess(options);
}

function withoutRequestId(response: z.infer<typeof WireObstructedSchema>) {
  const { requestId: _requestId, ...outcome } = response;
  return { ...outcome, issuer: nativeRefusalIssuer(outcome.code) };
}

function protocolObstruction(message: string) {
  return {
    kind: EchoTextHostOutcomeKinds.Obstructed,
    code: HOST_PROTOCOL_CODE,
    message,
    issuer: EchoRefusalIssuers.Host,
  } as const;
}

function wireObstruction(requestId: number, code: string, message: string): WireResponse {
  return {
    kind: EchoTextHostOutcomeKinds.Obstructed,
    requestId,
    code,
    message,
  };
}
