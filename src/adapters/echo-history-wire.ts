import { z } from 'zod';
import {
  HistoryBudget, HistoryCodes, HistoryCoverage, HistoryDecisions, HistoryDirections, HistoryKinds, followsHistoryEntry, obstructHistory,
  type EchoHistoryPort, type HistoryEntry, type HistoryPage, type HistoryRequest, type HistoryScope,
} from '../ports/echo-history.js';
import { EchoTextHostAdapterObstructionCodes } from '../ports/echo-text-contract-host.js';

export const HistoryId = z.string().regex(/^[0-9a-f]{64}$/u);
const U64_MAX = 18_446_744_073_709_551_615n;
const Tick = z.string().regex(/^(?:0|[1-9][0-9]{0,19})$/u).pipe(z.string().refine((s) => BigInt(s) <= U64_MAX));
const Scope = z.strictObject({
  worldlineId: HistoryId, historyBinding: HistoryId, bufferId: HistoryId, basisHeadId: HistoryId,
  direction: z.enum(HistoryDirections),
});
const Request = Scope.extend({
  limit: z.number().int().min(HistoryBudget.Min).max(HistoryBudget.Rows),
  resume: z.strictObject({ frontier: Tick, handle: HistoryId }).optional(),
});
const Row = z.strictObject({
  receipt: z.string().regex(/^[0-9a-f]{352}$/u),
  operation: z.uint32(),
  decision: z.enum(HistoryDecisions),
});
const Correlation = z.number().int().positive();
const Unknown = z.literal('unknown');
export const HistoryPageWire = Scope.extend({
  kind: z.literal(HistoryKinds.Page), requestId: Correlation, frontier: Tick,
  calls: z.number().int().min(HistoryBudget.Min).max(HistoryBudget.Calls),
  rows: z.array(Row).max(HistoryBudget.Rows), coverage: z.enum(HistoryCoverage), next: HistoryId.nullable(),
  binding: z.literal('unverified'), ranges: Unknown, gaps: Unknown, supported: z.literal('retained-edits'),
  inverse: z.literal('unsupported'), undo: Unknown, redo: Unknown,
});
export const HistoryClosedWire = z.strictObject({ kind: z.literal(HistoryKinds.Closed), requestId: Correlation });
const Failure = z.object({ kind: z.literal(HistoryKinds.Obstructed), code: z.enum(HistoryCodes) });
type Page = z.infer<typeof HistoryPageWire>;

// warp-core CausalTickReceiptRef::to_canonical_bytes, offsets in bytes.
const Offset = Object.freeze({ Tick: 32, GlobalTick: 40, Commit: 48, Submission: 80, Ticket: 112, Digest: 144 });
const REPLACE_RANGE_AS_TICK = 3_329_158_538;

function entry(row: z.infer<typeof Row>): HistoryEntry {
  const bytes = Buffer.from(row.receipt, 'hex');
  const tickAfter = bytes.readBigUInt64LE(Offset.Tick);
  const worldline = bytes.toString('hex', 0, Offset.Tick);
  const commit = bytes.toString('hex', Offset.Commit, Offset.Submission);
  const decided = row.decision === HistoryDecisions.Applied || row.decision === HistoryDecisions.Rejected;
  return {
    ...row, tickAfter, commitGlobalTick: bytes.readBigUInt64LE(Offset.GlobalTick),
    admittedTickId: `${worldline}:${tickAfter}:${commit}`,
    receiptId: bytes.toString('hex', Offset.Digest),
    submissionId: bytes.toString('hex', Offset.Submission, Offset.Ticket),
    action: row.operation === REPLACE_RANGE_AS_TICK && decided ? 'replace-range' : 'unspecified',
  };
}

function matches(scope: HistoryScope, page: Page) {
  return scope.bufferId === page.bufferId && scope.worldlineId === page.worldlineId
    && scope.historyBinding === page.historyBinding && scope.basisHeadId === page.basisHeadId
    && scope.direction === page.direction;
}

function consistent(request: HistoryRequest, page: Page) {
  if (!matches(request, page) || page.rows.length > request.limit) return false;
  if (page.next !== null && page.coverage === HistoryCoverage.Complete) return false;
  const resume = request.resume;
  return !resume || (page.frontier === resume.frontier && page.next !== resume.handle);
}

function validTick(tick: bigint, end: bigint) {
  return tick > 0n && tick <= end;
}

function ordered(page: Page, rows: readonly HistoryEntry[]) {
  const end = BigInt(page.frontier);
  let previous: HistoryEntry | undefined;
  for (const row of rows) {
    if (!row.receipt.startsWith(page.worldlineId)) return false;
    if (!validTick(row.tickAfter, end)) return false;
    if (!followsHistoryEntry(previous, row, page.direction)) return false;
    previous = row;
  }
  return true;
}

export function decodeHistoryPage(request: HistoryRequest, response: object) {
  const parsed = HistoryPageWire.safeParse(response);
  if (!parsed.success || !consistent(request, parsed.data)) return obstructHistory(HistoryCodes.Invalid);
  const { requestId: _requestId, undo, redo, ...page } = parsed.data;
  const rows = page.rows.map(entry);
  if (!ordered(parsed.data, rows)) return obstructHistory(HistoryCodes.Invalid);
  return { ...page, rows, undo: { kind: undo }, redo: { kind: redo } } satisfies HistoryPage;
}

type Reply = { readonly kind: string; readonly code?: string };

export function historyAdapter(send: (message: object) => Promise<Reply>): EchoHistoryPort {
  return {
    async read(input) {
      const request = Request.safeParse(input);
      if (!request.success) return obstructHistory(HistoryCodes.Invalid);
      const result = await send({ kind: HistoryKinds.Read, ...request.data });
      if (result.kind === HistoryKinds.Page) return decodeHistoryPage(request.data, result);
      if (result.code === EchoTextHostAdapterObstructionCodes.Unavailable) return obstructHistory(HistoryCodes.Unavailable);
      const failure = Failure.safeParse(result);
      return obstructHistory(failure.success ? failure.data.code : HistoryCodes.Invalid);
    },
    async release(historyBinding) {
      if (HistoryId.safeParse(historyBinding).success) await send({ kind: HistoryKinds.Close, historyBinding });
    },
  };
}
