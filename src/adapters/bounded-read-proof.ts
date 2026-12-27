import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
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

const HOST_BINARY_ENV = 'JEDIT_ECHO_HOST_BIN';
const HOST_WAL_DIRECTORY_ENV = 'JEDIT_ECHO_WAL_DIR';
const DEFAULT_HOST_BINARY = 'native/jedit-echo-host/target/debug/examples/bounded-read-proof';
const HOST_UNAVAILABLE_CODE = 'echo-host-unavailable';
const HOST_PROTOCOL_CODE = 'echo-host-protocol-obstructed';
const STDERR_LIMIT = 8192;
/** The id of an answer the host could not correlate; the adapter's ids start at 1. */
const UNCORRELATED_REQUEST_ID = 0;

const WireObstructedSchema = z.object({
  kind: z.literal(EchoBoundedReadOutcomeKinds.Obstructed),
  requestId: z.number().int().nonnegative(),
  code: z.string().min(1),
  message: z.string().min(1),
});

const WireResponseSchema = z.discriminatedUnion('kind', [
  WireBoundedReadOpenedSchema,
  WireBoundedReadSettledSchema,
  WireBoundedReadClosedSchema,
  WireObstructedSchema,
]);

type WireResponse = z.infer<typeof WireResponseSchema>;

const CorrelationSchema = z.object({ requestId: z.number().int().nonnegative() });

interface PendingRequest {
  readonly resolve: (response: WireResponse) => void;
}

export interface BoundedReadProofProcessOptions {
  readonly binaryPath?: string;
  readonly cwd?: string;
  readonly walDirectory?: string;
}

class BoundedReadProofProcess implements EchoBoundedReadHostPort {
  readonly #child: ChildProcessWithoutNullStreams;
  readonly #pending = new Map<number, PendingRequest>();
  #nextRequestId = 1;
  #terminalError: string | null = null;
  #stderr = '';

  constructor(options: BoundedReadProofProcessOptions) {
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
    this.#child.on('error', (error) => this.#fail(`Echo host process failed: ${error.message}`));
    this.#child.on('exit', (code, signal) => {
      const detail = this.#stderr.trim();
      this.#fail(
        `Echo host exited (code=${String(code)}, signal=${String(signal)})${detail.length === 0 ? '' : `: ${detail}`}`,
      );
    });
    process.once('exit', () => this.#child.kill());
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
      this.#child.once('exit', () => resolve());
      this.#child.stdin.end();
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
          this.#resolveObstructed(requestId, HOST_UNAVAILABLE_CODE, error.message);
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
    if (response.requestId !== UNCORRELATED_REQUEST_ID || response.kind !== EchoBoundedReadOutcomeKinds.Obstructed) {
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

export function createEchoBoundedReadHostProcess(
  options: BoundedReadProofProcessOptions = {},
): EchoBoundedReadHostPort & { close(): Promise<void> } {
  return new BoundedReadProofProcess(options);
}

function withoutRequestId(response: z.infer<typeof WireObstructedSchema>) {
  const { requestId: _requestId, ...outcome } = response;
  return outcome;
}

function protocolObstruction(message: string) {
  return {
    kind: EchoBoundedReadOutcomeKinds.Obstructed,
    code: HOST_PROTOCOL_CODE,
    message,
  } as const;
}

function wireObstruction(requestId: number, code: string, message: string): WireResponse {
  return {
    kind: EchoBoundedReadOutcomeKinds.Obstructed,
    requestId,
    code,
    message,
  };
}
