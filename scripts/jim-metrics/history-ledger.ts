import { sha256 } from './qualification-contract.ts';
import { imageMetadata, proposalMetadata, requireLedger, stamp, walFormat } from './wal-metadata.ts';
import type { MetadataFile, MetadataSource } from './wal-metadata.ts';

export interface LedgerLaunch { echoPin: string; release: string; writer: number }
export interface LedgerTerminal { order: number; release: string; attempt: string; receipt: string }
export interface LedgerFrame { sequence: number; basis: string; terminal: LedgerTerminal | null }
type Proposal = ReturnType<typeof proposalMetadata>;
type Header = ReturnType<typeof imageMetadata> & { seal: string };
interface Entry { proposal: Proposal; receipt: string }

function sameRecord(actual: Proposal, previous: Proposal) {
  return actual.recordId === previous.recordId && actual.attempt === previous.attempt
    && actual.realm === previous.realm && actual.next === previous.next && actual.invocationBytes === previous.invocationBytes;
}
function counts(n: number) {
  const session = n * (n + 1);
  return { nthCommand: 2 * n, session, coldRecovery: session / 2 };
}

export class HistoryLedger {
  private readonly source: MetadataSource;
  private readonly launch: LedgerLaunch;
  private readonly writers = new Set<number>();
  private readonly entries: Entry[] = [];
  private readonly attempts = new Set<string>();
  private readonly receipts = new Set<string>();
  private readonly stamps = new Set<string>();
  private readonly preexistingBytes: number;
  private header: Header | null = null;
  private basis = '';
  private commandWrites = 0;
  private executions = 0;
  private stopped = false;

  constructor(source: MetadataSource, launch: LedgerLaunch) {
    this.source = source;
    this.launch = { ...launch };
    requireLedger(launch.echoPin === walFormat.pin && sha256(launch.release), 'unverified format or release');
    this.switchWriter(launch.writer);
    const existing = source.existingBytes();
    requireLedger(existing === null, 'preexisting image bytes: ' + existing);
    this.preexistingBytes = 0;
  }
  private switchWriter(writer: number) {
    requireLedger(Number.isSafeInteger(writer) && writer > 0 && !this.writers.has(writer), 'expected fresh guarded writer');
    this.writers.add(writer);
    this.launch.writer = writer;
  }
  private checkLaunch(launch: LedgerLaunch) {
    requireLedger(launch.echoPin === this.launch.echoPin && launch.release === this.launch.release, 'changed pin or release');
  }
  private row(invocationBytes: number, recordId: string | null) {
    const last = this.header;
    requireLedger(last !== null, 'missing genesis');
    return { ordinal: this.entries.length, invocationBytes, recordId,
      retainedRecordBytes: recordId === null ? 0 : invocationBytes + walFormat.framing,
      preexistingBytes: this.preexistingBytes,
      genesisImageBytes: walFormat.genesisImage, commandReplacementBytes: this.commandWrites,
      accounting: { walBytes: last.end + walFormat.hash, cumulativeLogicalWrites: walFormat.genesisImage + this.commandWrites },
      sourceDerived: counts(this.entries.length) };
  }
  open(frame: LedgerFrame) {
    requireLedger(!this.stopped && this.header === null, 'duplicate open');
    this.stopped = true;
    requireLedger(frame.sequence === 0 && sha256(frame.basis) && frame.terminal === null, 'expected genesis projection');
    const image = this.source.visit(file => {
      requireLedger(file.bytes === walFormat.genesisImage, 'genesis length');
      const header = imageMetadata(file);
      return { ...header, seal: stamp(file, header.end) };
    });
    this.header = image;
    this.basis = frame.basis;
    this.stopped = false;
    return this.row(0, null);
  }
  private *prefix(file: MetadataFile) {
    let offset: number = walFormat.header;
    for (const [parent, entry] of this.entries.entries()) {
      const record = proposalMetadata(file, offset, parent, entry.proposal.next);
      requireLedger(sameRecord(record, entry.proposal), 'changed historical proposal');
      offset = record.next;
      yield record;
    }
  }
  private next(file: MetadataFile, last: Header, terminal: LedgerTerminal) {
    const header = imageMetadata(file);
    requireLedger(header.genesis === last.genesis, 'replaced genesis');
    const previous = this.entries.at(-1)?.proposal;
    let offset: number = walFormat.header;
    for (const checked of this.prefix(file)) offset = checked.next;
    const record = proposalMetadata(file, offset, this.entries.length, header.end);
    requireLedger(record.attempt === terminal.attempt, 'unmatched proposal or additional writer');
    requireLedger(!previous || record.realm === previous.realm, 'changed fence realm');
    requireLedger(!this.stamps.has(record.recordId), 'reused record stamp');
    return { header: { ...header, seal: stamp(file, header.end) }, record };
  }
  accept(launch: LedgerLaunch, frame: LedgerFrame) {
    requireLedger(!this.stopped && this.header !== null, 'trace stopped or unopened');
    this.stopped = true;
    this.checkLaunch(launch);
    const ordinal = this.entries.length + 1;
    const terminal = frame.terminal;
    requireLedger(launch.writer === this.launch.writer && frame.sequence === ordinal, 'unexpected writer or ordinal');
    requireLedger(sha256(frame.basis) && frame.basis !== this.basis && terminal !== null, 'no fresh committed projection');
    requireLedger(terminal.order === ordinal && terminal.release === launch.release && sha256(terminal.attempt)
      && sha256(terminal.receipt) && !this.attempts.has(terminal.attempt) && !this.receipts.has(terminal.receipt), 'conflict or retry');
    const previous = this.header;
    const { header, record } = this.source.visit(file => this.next(file, previous, terminal));
    // prepare and settle each call proposal/evaluate once against this record's actual parent.
    const prepare = record.evaluatedActions, settle = record.evaluatedActions;
    const derived = counts(ordinal);
    requireLedger(prepare + settle === derived.nthCommand && this.executions + prepare + settle === derived.session, 'proposal work tally');
    this.executions += prepare + settle;
    this.commandWrites += header.end + walFormat.hash;
    this.entries.push({ proposal: record, receipt: terminal.receipt });
    this.attempts.add(terminal.attempt);
    this.receipts.add(terminal.receipt);
    this.stamps.add(record.recordId);
    this.header = header;
    this.basis = frame.basis;
    this.stopped = false;
    return this.row(record.invocationBytes, record.recordId);
  }
  stop() { this.stopped = true; }
  private scan(file: MetadataFile, last: Header) {
    const header = imageMetadata(file);
    requireLedger(header.end === last.end && header.genesis === last.genesis, 'different recovery image');
    const recordIds: string[] = [];
    let offset: number = walFormat.header, work = 0;
    for (const record of this.prefix(file)) {
      offset = record.next;
      work += record.evaluatedActions;
      recordIds.push(record.recordId);
    }
    requireLedger(offset === header.end && stamp(file, offset) === last.seal && work === counts(recordIds.length).coldRecovery, 'incomplete replay');
    return { recordIds, replayedRecords: recordIds.length, derivedGenesisExecutions: work };
  }
  reopen(launch: LedgerLaunch, frame: LedgerFrame) {
    const last = this.header;
    const wasStopped = this.stopped;
    this.stopped = true;
    this.checkLaunch(launch);
    this.switchWriter(launch.writer);
    requireLedger(last !== null && frame.sequence === this.entries.length && frame.basis === this.basis, 'cold prefix mismatch');
    const entry = this.entries.at(-1), terminal = frame.terminal;
    const matches = entry ? terminal?.attempt === entry.proposal.attempt && terminal.receipt === entry.receipt
      && terminal.order === frame.sequence && terminal.release === launch.release : terminal === null;
    requireLedger(matches, 'cold terminal mismatch');
    const replay = this.source.visit(file => this.scan(file, last));
    this.stopped = wasStopped;
    return { ...replay, accounting: this.row(0, null).accounting };
  }
}
