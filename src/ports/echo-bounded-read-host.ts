/**
 * Jim's bounded read as a host capability. The host installs a compiled
 * bounded-read package and a grant over a worldline of facts, submits reads
 * through Echo's public admission path, runs the tick, and answers each
 * read's outcome with its Ambyte observation.
 */
export const EchoBoundedReadRequestKinds = Object.freeze({
  Open: 'bounded-read-open',
  Submit: 'bounded-read-submit',
  Outcome: 'bounded-read-outcome',
  Tick: 'bounded-read-tick',
  Close: 'bounded-read-close',
} as const);

export const EchoBoundedReadOutcomeKinds = Object.freeze({
  Opened: 'bounded-read-opened',
  Settled: 'bounded-read-settled',
  Closed: 'bounded-read-closed',
  Obstructed: 'obstructed',
} as const);

export const EchoBoundedReadAttachmentKinds = Object.freeze({
  Atom: 'atom',
  Descend: 'descend',
  Absent: 'absent',
} as const);

export const EchoBoundedReadBases = Object.freeze({
  Current: 'current',
  Opening: 'opening',
} as const);

export const EchoBoundedReadViolationCodes = Object.freeze({
  ChargeExceedsBound: 'charge-exceeds-bound',
} as const);

export const EchoBoundedReadPostures = Object.freeze({
  Committed: 'committed',
  Failed: 'failed',
  RefusedStale: 'refused-stale',
  RefusedOutsideKeys: 'refused-outside-keys',
  ReadOutsideAperture: 'read-outside-aperture',
  Violated: 'violated',
  AdmissionObstructed: 'admission-obstructed',
  Unsettled: 'unsettled',
  UnknownSubmission: 'unknown-submission',
} as const);

/** The refusal code for a request the client or the host can see is invalid. */
export const EchoBoundedReadInvalidRequestCode = 'invalid-request';

/**
 * A semantic budget is a count of `ambyte-tariff/2` units: a non-negative
 * integer a JavaScript number holds exactly, which is below the host's u64.
 */
export function isEchoBoundedReadBudget(budget: number): boolean {
  return Number.isSafeInteger(budget) && budget >= 0;
}

export type EchoBoundedReadPosture =
  typeof EchoBoundedReadPostures[keyof typeof EchoBoundedReadPostures];
export type EchoBoundedReadBasis = typeof EchoBoundedReadBases[keyof typeof EchoBoundedReadBases];

export type EchoBoundedReadAttachment =
  | {
      readonly kind: typeof EchoBoundedReadAttachmentKinds.Atom;
      readonly typeId: string;
      readonly bytesHex: string;
    }
  | { readonly kind: typeof EchoBoundedReadAttachmentKinds.Descend }
  | { readonly kind: typeof EchoBoundedReadAttachmentKinds.Absent };

export interface EchoBoundedReadFact {
  readonly warpId: string;
  readonly nodeId: string;
  readonly attachment: EchoBoundedReadAttachment;
}

export interface EchoBoundedReadNode {
  readonly warpId: string;
  readonly nodeId: string;
}

export interface EchoBoundedReadAddress extends EchoBoundedReadNode {
  readonly typeId: string;
}

export interface EchoBoundedReadOpenRequest {
  /** 1 to 64 bytes of `A-Z a-z 0-9 . _ -`; the host refuses any other key. */
  readonly sessionKey: string;
  /** The compiled package, lowercase hex. */
  readonly packageHex: string;
  /** The package's SHA-256 the client pinned, lowercase hex. */
  readonly packageSha256: string;
  readonly facts: readonly EchoBoundedReadFact[];
  /** Whether the grant carries the atom-read capability. */
  readonly readAtoms: boolean;
  /** The nodes the grant authorizes, or null for the whole worldline. */
  readonly authorizedNodes: readonly EchoBoundedReadNode[] | null;
}

export interface EchoBoundedReadSpec {
  readonly address: EchoBoundedReadAddress;
  readonly expectedHex: string;
  /** The semantic budget `B`, in units of `ambyte-tariff/2`: see `isEchoBoundedReadBudget`. */
  readonly budget: number;
  readonly aperture: readonly EchoBoundedReadNode[];
  readonly basis: EchoBoundedReadBasis;
}

export interface EchoBoundedReadSubmitRequest {
  readonly sessionKey: string;
  readonly reads: readonly EchoBoundedReadSpec[];
}

export interface EchoBoundedReadOutcomeRequest {
  readonly sessionKey: string;
  readonly submissionId: string;
}

export type EchoBoundedReadObservedOutcome =
  | { readonly kind: 'value'; readonly bytesHex: string }
  | { readonly kind: 'failure'; readonly code: string };

export interface EchoBoundedReadObservedRead extends EchoBoundedReadAddress {
  readonly kind: string;
}

export interface EchoBoundedReadObservation {
  /** SHA-256 of the canonical observation bytes, lowercase hex. */
  readonly digest: string;
  readonly charge: number;
  readonly canonicalHex: string;
  readonly outcome: EchoBoundedReadObservedOutcome;
  readonly reads: readonly EchoBoundedReadObservedRead[];
}

export interface EchoBoundedReadViolation {
  readonly code: string;
  readonly capability: string | null;
  readonly charge: number;
  /** The admitted bound `U`, below `charge`; present exactly for `charge-exceeds-bound`. */
  readonly bound?: number;
}

export interface EchoBoundedReadResult {
  readonly submissionId: string;
  readonly posture: EchoBoundedReadPosture;
  readonly commitId?: string;
  readonly decidedByCommitId?: string;
  readonly evaluationBasisId?: string;
  readonly observation?: EchoBoundedReadObservation;
  readonly violation?: EchoBoundedReadViolation;
  readonly stoppedAt?: EchoBoundedReadNode;
  readonly obstruction?: string;
}

export interface EchoBoundedReadOpened {
  readonly kind: typeof EchoBoundedReadOutcomeKinds.Opened;
  readonly sessionKey: string;
  readonly packageId: string;
}

/**
 * Why a batch stopped after some reads were accepted. The accepted reads are
 * in `results`, pending; `tickBoundedRead` advances them.
 */
export interface EchoBoundedReadHalt {
  readonly code: string;
  readonly message: string;
}

export interface EchoBoundedReadSettled {
  readonly kind: typeof EchoBoundedReadOutcomeKinds.Settled;
  readonly results: readonly EchoBoundedReadResult[];
  readonly halted?: EchoBoundedReadHalt;
}

export interface EchoBoundedReadClosed {
  readonly kind: typeof EchoBoundedReadOutcomeKinds.Closed;
  readonly sessionKey: string;
}

export interface EchoBoundedReadSessionRequest {
  readonly sessionKey: string;
}

export interface EchoBoundedReadObstructed {
  readonly kind: typeof EchoBoundedReadOutcomeKinds.Obstructed;
  readonly code: string;
  readonly message: string;
}

export interface EchoBoundedReadHostPort {
  openBoundedRead(
    request: EchoBoundedReadOpenRequest,
  ): Promise<EchoBoundedReadOpened | EchoBoundedReadObstructed>;
  submitBoundedReads(
    request: EchoBoundedReadSubmitRequest,
  ): Promise<EchoBoundedReadSettled | EchoBoundedReadObstructed>;
  /**
   * Reports unsettled reads and retryable admission obstructions after one tick.
   * Durable refusals remain queryable across restarts without taking a pending slot.
   */
  tickBoundedRead(
    request: EchoBoundedReadSessionRequest,
  ): Promise<EchoBoundedReadSettled | EchoBoundedReadObstructed>;
  /** Frees a session; its WAL stays, so opening the key again recovers its outcomes. */
  closeBoundedRead(
    request: EchoBoundedReadSessionRequest,
  ): Promise<EchoBoundedReadClosed | EchoBoundedReadObstructed>;
  boundedReadOutcome(
    request: EchoBoundedReadOutcomeRequest,
  ): Promise<EchoBoundedReadSettled | EchoBoundedReadObstructed>;
}
