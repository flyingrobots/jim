import { OracleFrame } from './frame.ts';
import type { Driver, Opening } from './session.ts';
import type { TerminalSession } from './session.ts';
import { Phase, Status } from './timing.ts';
import { Key } from './qualification-command.ts';
import type { HistoryEntry, RecoveredHistory } from './qualification-history-types.ts';
import type { Segment } from './history-control.ts';
import type { HistoryObservation } from './history-observation.ts';
import { expectedRegister, expectedText, HistoryProof } from './history-proof.ts';
import { LedgerError, requireLedger } from './wal-metadata.ts';

const enablePaste = '\x1b[?2004h', disablePaste = '\x1b[?2004l';
const maxFrameBytes = 512;
const shutdown = Buffer.from([3]); // Physical Ctrl-C.
const wireRefused = 'obstructed';
const refusedMessage = 'Jim refused the request';
type Observations = Pick<HistoryObservation, 'next' | 'sourceDigest' | 'verification'>;
export type HistoryEvent = ReturnType<Observations['next']>;
const visible = (ordinal: number, opening: boolean, newline: string) => (opening ? enablePaste : '')
  + expectedText(ordinal) + newline + 'normal  graph rope  cursor 0  register ' + expectedRegister(ordinal) + '  pending   ^C quit' + newline;

// The raw-mode PTY may preserve LF or translate it to CRLF. Both alternatives
// require the entire expected document and status, including a consistent line ending.
export class HistoryFrame extends OracleFrame {
  private readonly alternatives: { bytes: Buffer; ordinal: number }[];
  matchedOrdinal: number | null = null;
  private received = Buffer.alloc(0);
  private readonly read: () => HistoryEvent;
  private readonly refused: (code: string) => void;
  private readonly opening: boolean;
  private refusal: { code: string; lines: Buffer[] } | null = null;
  constructor(ordinal: number, opening: boolean, read: () => HistoryEvent, refused: (code: string) => void, extension?: number) {
    const ordinals = extension === undefined ? [ordinal] : [ordinal, extension];
    const alternatives = ordinals.flatMap(n => ['\n', '\r\n'].map(eol => ({ ordinal: n, bytes: Buffer.from(visible(n, opening, eol)) })));
    super(alternatives[0]?.bytes ?? Buffer.alloc(0));
    this.alternatives = alternatives;
    this.read = read;
    this.refused = refused;
    this.opening = opening;
  }
  override feed(part: Buffer) {
    if (part.length + this.received.length > maxFrameBytes) return Status.Unmatched;
    this.received = Buffer.concat([this.received, part]);
    const prefix = (target: Buffer) => target.subarray(0, this.received.length).equals(this.received);
    if (this.alternatives.some(target => prefix(target.bytes))) {
      const match = this.alternatives.find(target => target.bytes.equals(this.received));
      this.matchedOrdinal = match?.ordinal ?? null;
      return match ? Status.Complete : null;
    }
    if (!this.refusal) {
      try {
        const { reply } = this.read();
        if (reply.kind !== wireRefused || !/^[a-z-]{1,60}$/u.test(reply.code) || reply.message !== refusedMessage) return Status.Unmatched;
        const line = (this.opening ? enablePaste : '') + reply.code + ' ' + refusedMessage;
        this.refusal = { code: reply.code, lines: ['\n', '\r\n'].map(eol => Buffer.from(line + eol)) };
      } catch { return Status.Unmatched; }
    }
    for (const target of this.refusal.lines) {
      if (this.received.equals(target) || Buffer.concat([target, Buffer.from(disablePaste)]).equals(this.received)) {
        this.refused(this.refusal.code);
        return Status.Refused;
      }
      if (prefix(target) || prefix(Buffer.concat([target, Buffer.from(disablePaste)]))) return null;
    }
    return Status.Unmatched;
  }
}

export class HistoryDriver implements Driver {
  readonly opening: Opening & { frame: HistoryFrame };
  extension: ReturnType<HistoryProof['extend']>['extension'] | null = null;
  readonly entries: HistoryEntry[] = [];
  recovered: RecoveredHistory | null = null;
  writer: number | null = null;
  failure: string | null = null;
  private readonly segment: Segment;
  private readonly observations: Observations;
  private readonly proof: HistoryProof;
  private readonly cancel: () => void;
  private quitting = false;
  constructor(segment: Segment, observations: Observations, proof: HistoryProof, cancel: () => void) {
    requireLedger(!segment.recovery || segment.end === segment.start, 'recovery must be read-only');
    this.segment = segment;
    this.observations = observations;
    this.proof = proof;
    this.cancel = cancel;
    this.opening = { phase: segment.index === 0 ? Phase.ColdImport : Phase.Reopen, frame: this.frame(segment.start, true) };
  }
  private frame(n: number, opening: boolean) {
    return new HistoryFrame(n, opening, () => this.observations.next(), code => { this.failure = 'provider-refused/' + code; },
      opening && this.segment.recovery ? n + 1 : undefined);
  }
  onFrame(session: TerminalSession) {
    if (this.quitting) { session.done(); return; }
    try {
      const event = this.observations.next();
      this.writer ??= event.writer;
      requireLedger(this.writer === event.writer, 'writer changed');
      const { start, end } = this.segment;
      if (!this.recovered) {
        const first = session.timing.rows[0];
        const io = this.observations.verification();
        requireLedger(first?.dispatchNs != null && first.frameNs !== null && io !== null && io.readBytes === Buffer.byteLength(expectedText(start))
          && io.beginNs >= first.dispatchNs && io.endNs > io.beginNs && io.endNs <= first.frameNs, 'unverified source read');
        const rendered = this.opening.frame.matchedOrdinal;
        requireLedger(event.reply.kind === 'projection' && event.reply.sequence === rendered, 'wire and rendered opening disagree');
        if (rendered === start) this.recovered = this.proof.open(event, this.observations.sourceDigest(), start);
        else {
          requireLedger(this.segment.recovery && rendered === start + 1, 'unexpected cold prefix');
          const result = this.proof.extend(event, this.observations.sourceDigest(), start);
          this.recovered = result.recovered;
          this.extension = result.extension;
        }
      } else this.entries.push(this.proof.accept(event, this.observations.sourceDigest(), start + this.entries.length + 1, session.timing.rows.length));
      const n = start + this.entries.length;
      if (n < end) {
        session.submit({ phase: Phase.Toggle, input: Buffer.from(Key.Toggle), frame: this.frame(n + 1, false) });
        if (session.timing.rows.at(-1)?.status === Status.Pending) this.proof.dispatched(n + 1);
      } else {
        this.quitting = true;
        session.submit({ phase: Phase.Shutdown, input: shutdown, frame: new OracleFrame(Buffer.from(disablePaste)) });
      }
    } catch (error) {
      this.failure = error instanceof LedgerError ? error.message : 'wire-observation-mismatch';
      this.cancel();
    }
  }
}
