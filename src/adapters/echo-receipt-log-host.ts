import {
  EchoTextHostAdapterObstructionCodes,
  EchoTextHostOutcomeKinds,
  type EchoTextContractHostPort,
} from '../ports/echo-text-contract-host.js';
import {
  EchoReceiptLogEntryKinds,
  EchoRefusalIssuers,
  type EchoRefusalIssuer,
  type EchoReceiptLogEntry,
  type EchoReceiptLogPort,
} from '../ports/echo-receipt-log.js';

/** The most entries kept; the oldest are dropped first. */
export const ECHO_RECEIPT_LOG_CAPACITY = 256;

export interface EchoReceiptLoggedHost {
  readonly host: EchoTextContractHostPort;
  readonly receiptLog: EchoReceiptLogPort;
}

const ADAPTER_CODES: ReadonlySet<string> = new Set(Object.values(EchoTextHostAdapterObstructionCodes));

interface LoggableOutcome {
  readonly kind: string;
  readonly code?: string;
  readonly issuer?: EchoRefusalIssuer;
  readonly receiptId?: string;
  readonly admittedTickId?: string;
}

/**
 * Wraps an Echo host so each applied receipt and each refusal code is logged
 * as the host reports it, with who issued the refusal. The wrapper forwards every call and outcome
 * unchanged, so a host behaves the same inside it.
 */
export function withEchoReceiptLog(
  host: EchoTextContractHostPort,
  capacity: number = ECHO_RECEIPT_LOG_CAPACITY,
): EchoReceiptLoggedHost {
  const log: EchoReceiptLogEntry[] = [];
  const logged = async <T extends LoggableOutcome>(outcome: Promise<T>): Promise<T> => {
    const settled = await outcome;
    const entry = entryOf(settled);
    if (entry !== undefined) {
      log.push(entry);
      if (log.length > capacity) log.splice(0, log.length - capacity);
    }
    return settled;
  };
  const refresh = host.refreshBuffer?.bind(host);
  const snapshot = host.observeSnapshot?.bind(host);
  const wrapped: EchoTextContractHostPort = {
    ...(snapshot && { observeSnapshot: (request) => logged(snapshot(request)) }),
    ...(refresh && { refreshBuffer: (request) => logged(refresh(request)) }),
    openBuffer: (request) => logged(host.openBuffer(request)),
    replaceRange: (request) => logged(host.replaceRange(request)),
    declareCheckpoint: (request) => logged(host.declareCheckpoint(request)),
    observeWindow: (request) => logged(host.observeWindow(request)),
    ...(host.close === undefined ? {} : { close: () => host.close?.() ?? Promise.resolve() }),
  };
  return { host: wrapped, receiptLog: { entries: () => [...log] } };
}

function entryOf(outcome: LoggableOutcome): EchoReceiptLogEntry | undefined {
  if (outcome.receiptId !== undefined && outcome.admittedTickId !== undefined) {
    return {
      kind: EchoReceiptLogEntryKinds.Applied,
      receiptId: outcome.receiptId,
      admittedTickId: outcome.admittedTickId,
    };
  }
  // A code the adapter made up because Echo never answered is not a refusal.
  const refused = outcome.kind === EchoTextHostOutcomeKinds.Obstructed &&
    outcome.code !== undefined &&
    !ADAPTER_CODES.has(outcome.code);
  return refused ? { kind: EchoReceiptLogEntryKinds.Refused, code: outcome.code, issuer: outcome.issuer ?? EchoRefusalIssuers.Echo } : undefined;
}
