import { createHash } from 'node:crypto';
import { Key } from './qualification-command.ts';
import { HistoryLedger } from './history-ledger.ts';
import type { LedgerLaunch } from './history-ledger.ts';
import type { HistoryObservation } from './history-observation.ts';
import type { HistoryEntry, HistoryState, RecoveredHistory } from './qualification-history-types.ts';
import { extendedRecovery } from './history-extended-recovery.ts';
import { imageMetadata, requireLedger } from './wal-metadata.ts';
import type { MetadataSource } from './wal-metadata.ts';

export const legacyText = 'aA';
export const legacyDigest = (value: string) => createHash('sha256').update(value).digest('hex');
export const expectedText = (ordinal: number) => ordinal % 2 ? 'AA' : legacyText;
export const expectedRegister = (ordinal: number) => ordinal === 0 ? '' : ordinal % 2 ? 'a' : 'A';
type Event = ReturnType<HistoryObservation['next']>;
type Projection = Extract<Event['reply'], { kind: 'projection' }>;

function state(reply: Projection, sourceDigest: string, n: number): HistoryState {
  requireLedger(reply.sequence === n && reply.text === expectedText(n) && reply.register === expectedRegister(n)
    && reply.cursor === 0 && reply.mode === 'normal' && reply.pending === '' && sourceDigest === legacyDigest(legacyText),
  'history projection mismatch');
  return { retained: reply.sequence, head: reply.basis, bytes: Buffer.byteLength(reply.text), cursor: reply.cursor,
    sourceDigest, editedDigest: legacyDigest(reply.text), registerDigest: legacyDigest(reply.register) };
}
export class HistoryProof {
  private readonly source: MetadataSource;
  private readonly release: string;
  private readonly echoPin: string;
  private ledger: HistoryLedger | null = null;
  private genesis: string | null = null;
  private pending: number | null = null;
  private readonly writers = new Set<number>();
  private current: HistoryState | null = null;
  private editHead: string | null = null;
  readonly costs: (ReturnType<HistoryLedger['accept']> & { priorEditHead: string; editHead: string; attempt: string; receipt: string })[] = [];
  constructor(source: MetadataSource, echoPin: string, release: string) {
    // The first writer PID is observed only after startup. Freeze the fresh-directory
    // observation before that process exists, then perform every visit on the pinned directory.
    const fresh = source.existingBytes();
    requireLedger(fresh === null, 'preexisting image');
    this.source = { existingBytes: () => fresh, visit: inspect => source.visit(file => {
      this.genesis ??= imageMetadata(file).genesis;
      return inspect(file);
    }) };
    this.release = release;
    this.echoPin = echoPin;
  }
  private launch(event: Event): LedgerLaunch {
    return { release: this.release, echoPin: this.echoPin, writer: event.writer };
  }
  open(event: Event, sourceDigest: string, n: number): RecoveredHistory {
    const reply = event.reply;
    requireLedger(reply.kind === 'projection' && event.requestBasis === null && event.requestSequence === null, 'expected open exchange');
    requireLedger(!this.writers.has(event.writer), 'repeated cold writer');
    this.writers.add(event.writer);
    const observed = state(reply, sourceDigest, n);
    const frame = { basis: reply.basis, sequence: reply.sequence, terminal: reply.evidence };
    if (this.ledger) {
      requireLedger(this.current?.head === reply.basis && (reply.edit?.head ?? null) === this.editHead, 'cold edit head mismatch');
      return { state: observed, ...this.ledger.reopen(this.launch(event), frame) };
    }
    requireLedger(n === 0 && reply.edit === null, 'unexpected fresh projection');
    this.ledger = new HistoryLedger(this.source, this.launch(event));
    const initial = this.ledger.open(frame);
    this.current = observed;
    return { state: observed, accounting: initial.accounting, replayedRecords: 0, recordIds: [], derivedGenesisExecutions: 0 };
  }
  accept(event: Event, sourceDigest: string, n: number, row: number): HistoryEntry {
    const reply = event.reply;
    requireLedger(this.ledger !== null && this.current !== null && reply.kind === 'projection' && reply.evidence !== null && reply.edit !== null,
      'expected fresh edit projection');
    requireLedger(event.requestSequence === n && event.requestBasis === this.current.head
      && (this.editHead === null || reply.edit.priorHead === this.editHead), 'disconnected edit');
    const observed = state(reply, sourceDigest, n);
    const cost = this.ledger.accept(this.launch(event), { basis: reply.basis, sequence: reply.sequence, terminal: reply.evidence });
    this.pending = null;
    this.costs.push({ ...cost, priorEditHead: reply.edit.priorHead, editHead: reply.edit.head, attempt: reply.evidence.attempt, receipt: reply.evidence.receipt });
    const predecessor = this.current.head;
    this.current = observed;
    this.editHead = reply.edit.head;
    return { state: observed, accounting: cost.accounting, predecessor, recordId: cost.recordId,
      command: { row, input: Key.Toggle, inputKeys: 1, inputBytes: 1, entryFrames: 0, ticks: 1, invocations: 1,
        invocationBytes: cost.invocationBytes, receipt: reply.evidence.receipt, obstruction: null } };
  }
  dispatched(ordinal: number) { this.pending = ordinal; }
  extend(event: Event, sourceDigest: string, acknowledged: number) {
    const n = acknowledged + 1;
    const reply = event.reply;
    requireLedger(this.pending === n && acknowledged === this.costs.length && this.current?.retained === acknowledged
      && this.genesis !== null && this.ledger !== null && event.requestBasis === null && event.requestSequence === null
      && !this.writers.has(event.writer) && Number.isSafeInteger(event.writer) && event.writer > 0, 'unexpected recovery extension');
    requireLedger(reply.kind === 'projection' && reply.evidence !== null && reply.edit !== null && reply.basis !== this.current.head
      && reply.edit.priorHead !== reply.edit.head && (this.editHead === null || this.editHead === reply.edit.priorHead)
      && reply.evidence.order === n && reply.evidence.release === this.release, 'unbound recovery edit');
    const observed = state(reply, sourceDigest, n);
    const genesis = this.genesis, terminal = reply.evidence;
    const { recovery, extension } = this.source.visit(file => extendedRecovery(file, genesis, this.costs, terminal));
    this.writers.add(event.writer);
    this.pending = null;
    this.ledger.stop();
    return { recovered: { state: observed, ...recovery }, extension };
  }
  stop() { this.ledger?.stop(); }
}
