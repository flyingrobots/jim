export const HistoryDirections = Object.freeze({ Newest: 'newest-first', Oldest: 'oldest-first' } as const);
export const HistoryKinds = Object.freeze({
  Read: 'history', Page: 'history-page', Close: 'history-close', Closed: 'history-closed', Obstructed: 'obstructed',
} as const);
export const HistoryCodes = Object.freeze({
  Denied: 'history-denied', Invalid: 'history-invalid', Stale: 'history-stale', Unavailable: 'history-unavailable',
} as const);
export const HistoryCoverage = Object.freeze({ Complete: 'complete', Incomplete: 'incomplete' } as const);
export const HistoryDecisions = Object.freeze({
  Applied: 'applied', Rejected: 'rejected', NoRule: 'no-matching-rule', Unknown: 'unknown',
} as const);
export const HistoryBudget = Object.freeze({ Min: 1, Rows: 64, Calls: 4 } as const);
type ValueOf<T> = T[keyof T];
export type HistoryDirection = ValueOf<typeof HistoryDirections>;
export type Coverage = ValueOf<typeof HistoryCoverage>;

export interface HistoryGrant {
  readonly historyBinding: string;
  readonly worldlineId: string;
}

export interface HistoryScope extends HistoryGrant {
  readonly bufferId: string;
  readonly basisHeadId: string;
  readonly direction: HistoryDirection;
}

export interface HistoryRequest extends HistoryScope {
  readonly limit: number;
  readonly resume?: { readonly frontier: string; readonly handle: string };
}

export interface HistoryEntry {
  /** Echo's full canonical causal coordinate, including submission identity. */
  readonly receipt: string;
  readonly submissionId: string;
  readonly receiptId: string;
  readonly admittedTickId: string;
  readonly tickAfter: bigint;
  readonly commitGlobalTick: bigint;
  readonly operation: number;
  readonly decision: ValueOf<typeof HistoryDecisions>;
  readonly action: 'replace-range' | 'unspecified';
  readonly inverseOf?: string;
}

export type HistoryEligibility =
  | { readonly kind: 'target'; readonly receipt: string }
  | { readonly kind: 'confirmed-absent' }
  | { readonly kind: 'obstructed'; readonly reason: string }
  | { readonly kind: 'unknown' };

export interface HistoryPage extends HistoryScope {
  readonly kind: typeof HistoryKinds.Page;
  readonly frontier: string;
  readonly calls: number;
  readonly rows: readonly HistoryEntry[];
  readonly coverage: Coverage;
  readonly next: string | null;
  readonly binding: 'unverified';
  readonly ranges: 'unknown';
  readonly gaps: 'unknown';
  readonly supported: 'retained-edits';
  readonly inverse: 'unsupported' | 'supported';
  readonly undo: HistoryEligibility;
  readonly redo: HistoryEligibility;
}

/** Echo orders by tick, then by submission bytes within the common commit. */
export function followsHistoryEntry(previous: HistoryEntry | undefined, row: HistoryEntry, direction: HistoryDirection) {
  if (!previous) return true;
  const newest = direction === HistoryDirections.Newest;
  if (previous.tickAfter !== row.tickAfter) {
    return newest ? row.tickAfter < previous.tickAfter : row.tickAfter > previous.tickAfter;
  }
  if (previous.receiptId !== row.receiptId) return false;
  if (previous.admittedTickId !== row.admittedTickId || previous.commitGlobalTick !== row.commitGlobalTick) return false;
  // Canonical lower-case hex has the same lexical order as its raw bytes.
  return newest ? row.submissionId < previous.submissionId : row.submissionId > previous.submissionId;
}

export function selectedHistoryEntry(page: Pick<HistoryPage, 'rows'>, receipt: string): HistoryEntry | undefined {
  return page.rows.find((entry) => entry.receipt === receipt);
}

export function obstructHistory(code: ValueOf<typeof HistoryCodes>) {
  return { kind: HistoryKinds.Obstructed, code } as const;
}

export type HistoryObstruction = ReturnType<typeof obstructHistory>;

export interface EchoHistoryPort {
  read(request: HistoryRequest): Promise<HistoryPage | HistoryObstruction>;
  release(historyBinding: string): Promise<void>;
}
