export const Phase = Object.freeze({
  ColdImport: 'cold-import', Reopen: 'reopen', Navigation: 'navigation', Toggle: 'toggle',
  Deletion: 'deletion', Shutdown: 'shutdown', Positioning: 'positioning', Warmup: 'warmup', Final: 'final-move',
});
export type PhaseName = typeof Phase[keyof typeof Phase];
export const Status = Object.freeze({
  Pending: 'pending', Complete: 'complete', Missed: 'missed', Refused: 'refused',
  Timeout: 'timeout', Missing: 'missing-frame', Unmatched: 'unmatched', WriteFailed: 'write-failed',
});
export type Disposition = typeof Status[keyof typeof Status];
export const TimingFault = Object.freeze({ UnfinishedSchedule: 'unfinished schedule' });
export interface TimedEvent {
  ordinal: number; phase: PhaseName; intendedNs: number; dispatchNs: number | null; frameNs: number | null;
  decidedNs: number | null; status: Disposition;
}
export type Clock = () => number;
export function count(value: number) { return Number.isSafeInteger(value) && value >= 0; }
export class Timing {
  readonly rows: TimedEvent[] = [];
  private readonly clock: Clock;
  private pending: TimedEvent | null = null;
  private lastNs = 0;
  constructor(clock: Clock) { this.clock = clock; }
  now() {
    const ns = this.clock();
    if (!count(ns) || ns < this.lastNs) throw new RangeError('invalid monotonic time');
    this.lastNs = ns;
    return ns;
  }
  private row(phase: PhaseName, intendedNs: number, status: Disposition) {
    const now = this.now();
    if (!count(intendedNs) || intendedNs > now) throw new RangeError('invalid intended dispatch');
    const missed = status === Status.Missed;
    const row = { ordinal: this.rows.length + 1, phase, intendedNs, status,
      dispatchNs: missed ? null : now, frameNs: null, decidedNs: missed ? now : null };
    this.rows.push(row);
    return row;
  }
  start(phase: PhaseName, intendedNs: number) {
    if (this.pending) throw new RangeError('pending request');
    this.pending = this.row(phase, intendedNs, Status.Pending);
  }
  miss(phase: PhaseName, intendedNs: number) { this.row(phase, intendedNs, Status.Missed); }
  finish(status: Exclude<Disposition, 'pending' | 'missed'>, observedNs = this.now()) {
    const row = this.pending;
    if (!row) throw new RangeError('no pending request');
    if (row.dispatchNs === null || !count(observedNs) || observedNs < row.dispatchNs || observedNs > this.lastNs) throw new RangeError('invalid event time');
    row.decidedNs = observedNs;
    if (status === Status.Complete || status === Status.Refused) row.frameNs = row.decidedNs;
    row.status = status;
    this.pending = null;
  }
}
