import { Phase, Status, Timing, TimingFault } from './timing.ts';
import type { Clock, PhaseName } from './timing.ts';
import type { Session } from '../jim-scale-guard/group.ts';
import { OracleFrame } from './frame.ts';

export interface Gesture {
  phase: PhaseName; input: Uint8Array; frame: OracleFrame;
}
export interface Opening { phase: typeof Phase.ColdImport | typeof Phase.Reopen; frame: OracleFrame }
export interface Driver {
  opening: Opening;
  inspectBytes?(bytes: Uint8Array, observedNs: number): void;
  onFrame(session: TerminalSession): void;
}
export class TerminalSession {
  readonly timing: Timing;
  readonly faults: string[] = [];
  readonly backpressure: number[] = [];
  private transport?: Session;
  private expected: OracleFrame | null = null;
  private readonly driver: Driver;
  private readonly stop: () => void;
  private closed = false;
  private expired = false;
  constructor(clock: Clock, driver: Driver, stop: () => void) {
    this.timing = new Timing(clock);
    this.driver = driver;
    this.stop = stop;
  }
  release() {
    const { phase, frame } = this.driver.opening;
    this.timing.start(phase, this.timing.now());
    this.expected = frame;
  }
  attach(transport: Session) { this.transport = transport; }
  submit(gesture: Gesture, intendedNs = this.timing.now()) {
    if (this.closed || this.expired || !this.transport) throw new RangeError('terminal unavailable');
    if (this.expected) { this.timing.miss(gesture.phase, intendedNs); return; }
    this.expected = gesture.frame;
    this.timing.start(gesture.phase, intendedNs);
    try {
      if (!this.transport.write(gesture.input)) this.backpressure.push(this.timing.rows.length);
    } catch {
      this.timing.finish(Status.WriteFailed);
      this.expected = null;
      this.stop();
    }
  }
  timeout() {
    this.expired = true;
    if (this.expected) { this.timing.finish(Status.Timeout); this.expected = null; }
  }
  bytes(bytes: Buffer) {
    if (this.expired) return;
    const observedNs = this.timing.now();
    if (!this.expected) { this.faults.push('unsolicited output'); this.stop(); return; }
    const status = this.expected.feed(bytes);
    this.driver.inspectBytes?.(Uint8Array.from(bytes), observedNs);
    if (!status) return;
    this.expected = null;
    this.timing.finish(status, observedNs);
    if (status !== Status.Complete) { this.stop(); return; }
    this.driver.onFrame(this);
  }
  done() {
    if (this.expected) throw new RangeError('unfinished frame');
    this.closed = true;
  }
  finish(unfinished: typeof Status.Missing | typeof Status.Timeout) {
    if (this.expected) { this.timing.finish(unfinished); this.expected = null; }
    if (!this.closed) this.faults.push(TimingFault.UnfinishedSchedule);
  }
}
