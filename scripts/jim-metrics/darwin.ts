import type { FrozenTrial } from '../jim-scale-guard/macos.ts';
import { output } from '../jim-scale-guard/system.ts';
import { count } from './timing.ts';
import type { Clock } from './timing.ts';
import type { Lifetimes, Resident, Sample } from './memory.ts';
import { Acquisition, Memory } from './memory.ts';

const ps = '/bin/ps';
const KiB = 1024;
const nsPerMs = 1_000_000;
const groupFields = ['-A', '-o', 'pgid=,pid=,rss='];
export const noLifetimes = (): Lifetimes => ({ complete: false, pids: [], highWater: [] });
export function maxRssFromDarwinTime(report: string) {
  const lines = report.split(/\r?\n/).filter(line => line.includes('maximum resident set size'));
  const match = lines.length === 1 && /^\s*(\d+)\s+maximum resident set size\s*$/.exec(lines[0] ?? '');
  const bytes = match ? Number(match[1]) : 0;
  if (!bytes || !count(bytes)) throw new RangeError('missing or ambiguous Darwin maximum RSS');
  return bytes;
}
export function groupRss(text: string, group: number): Resident[] {
  const rows: Resident[] = [];
  for (const line of text.trim().split('\n')) {
    const fields = /^\s*(\d+)\s+(\d+)\s+(\d+)\s*$/.exec(line);
    if (!fields) throw new RangeError('malformed Darwin process census');
    if (Number(fields[1]) === group && Number(fields[3]) > 0) rows.push({ pid: Number(fields[2]), bytes: Number(fields[3]) * KiB });
  }
  return rows;
}
export interface Accounting {
  // Only trusted, independent lifecycle accounting may mark this census complete.
  // The same PID across distinct lifetimes is unsupported and must invalidate it.
  beforeLaunch?(frozen: FrozenTrial): Promise<void>;
  start?(group: number): void;
  finish(): Promise<Lifetimes>;
  instrumentationPids(): number[];
}
export class DarwinSampler {
  private readonly clock: Clock;
  private readonly accounting: Accounting;
  private readonly intervalMs: number;
  private readonly memory: Memory;
  private readonly raw: Sample[] = [];
  private timer?: NodeJS.Timeout;
  private active: Promise<void> = Promise.resolve();
  private running = false;
  constructor(clock: Clock, intervalMs: number, accounting: Accounting) {
    if (!count(intervalMs) || intervalMs < 1) throw new RangeError('invalid RSS sampling period');
    this.clock = clock;
    this.intervalMs = intervalMs;
    this.accounting = accounting;
    this.memory = new Memory(intervalMs * nsPerMs);
  }
  async beforeLaunch(frozen: FrozenTrial) { await this.accounting.beforeLaunch?.(frozen); }
  start(group: number) {
    if (this.running) throw new RangeError('sampler already active');
    this.accounting.start?.(group);
    this.running = true;
    const read = async () => {
      const beginNs = this.clock();
      try {
        const processes = groupRss(await output(ps, groupFields), group);
        if (processes.length) this.raw.push({ beginNs, endNs: this.clock(), processes, acquisition: Acquisition.Sweep });
      } catch { this.memory.faults.push('Darwin process census unavailable'); this.running = false; }
      if (this.running) this.timer = setTimeout(loop, this.intervalMs);
    };
    const loop = () => { this.active = read(); };
    loop();
  }
  async finish() {
    this.running = false;
    clearTimeout(this.timer);
    await this.active;
    let lifetimes = noLifetimes();
    let excluded: number[] = [];
    try {
      lifetimes = await this.accounting.finish();
      excluded = this.accounting.instrumentationPids();
      if (excluded.some(pid => lifetimes.pids.includes(pid))) throw new RangeError('workload PID excluded');
    } catch { this.memory.faults.push('incomplete lifetime accounting'); excluded = []; }
    for (const row of this.raw) {
      const processes = row.processes.filter(p => !excluded.includes(p.pid));
      if (processes.length) this.memory.sample({ ...row, processes });
    }
    return this.memory.result(lifetimes);
  }
}
