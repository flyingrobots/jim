import { count } from './timing.ts';

export const rssLimit = 512 * 1024 ** 2;
export const Acquisition = Object.freeze({ Simultaneous: 'simultaneous', Sweep: 'sweep' });
export const Coverage = Object.freeze({
  Within: 'within', Exceeded: 'exceeded', Straddles: 'straddles', Incomplete: 'incomplete',
});
export interface Resident { pid: number; bytes: number }
export interface Sample {
  beginNs: number; endNs: number; acquisition: typeof Acquisition[keyof typeof Acquisition]; processes: Resident[];
}
export interface Lifetimes { complete: boolean; pids: number[]; highWater: Resident[] }
const validPid = (pid: number) => count(pid) && pid > 1;
function unique(pids: number[]) { return pids.every(validPid) && new Set(pids).size === pids.length; }
function validRows(rows: Resident[]) {
  return rows.length > 0 && unique(rows.map(row => row.pid)) && rows.every(row => count(row.bytes) && row.bytes > 0);
}
function sum(rows: Resident[]) { return rows.reduce((total, row) => total + row.bytes, 0); }
function largest(rows: Resident[]) { return rows.reduce((max, row) => Math.max(max, row.bytes), 0); }
export class Memory {
  readonly intervalNs: number;
  readonly series: Sample[] = [];
  readonly faults: string[] = [];
  constructor(intervalNs: number) {
    if (!count(intervalNs) || !intervalNs) throw new RangeError('invalid sample interval');
    this.intervalNs = intervalNs;
  }
  sample(s: Sample) {
    if (!count(s.beginNs) || !count(s.endNs) || s.endNs < s.beginNs || s.beginNs < (this.series.at(-1)?.endNs ?? 0)
      || !Object.values(Acquisition).includes(s.acquisition) || !validRows(s.processes) || !count(sum(s.processes))) {
      this.faults.push('invalid RSS sample');
      return;
    }
    this.series.push(structuredClone(s));
  }
  result(lifetimes: Lifetimes) {
    const highs = lifetimes.highWater;
    const validHighs = validRows(highs);
    const maxima = new Map(highs.map(r => [r.pid, r.bytes]));
    const covers = this.series.every(s => s.processes.every(row => (maxima.get(row.pid) ?? -1) >= row.bytes));
    const inventory = unique(lifetimes.pids) && lifetimes.pids.length === highs.length && lifetimes.pids.every(pid => maxima.has(pid));
    const complete = lifetimes.complete && covers && inventory && validHighs && this.series.length > 0 && !this.faults.length;
    const upperBytes = complete && count(sum(highs)) ? sum(highs) : null;
    let maxSimultaneousBytes: number | null = null;
    let maxSweepBytes: number | null = null;
    let lowerBytes = validHighs ? largest(highs) : 0;
    for (const sample of this.series) {
      const total = sum(sample.processes);
      if (sample.acquisition === Acquisition.Simultaneous || sample.processes.length === 1) {
        maxSimultaneousBytes = Math.max(maxSimultaneousBytes ?? 0, total);
      } else maxSweepBytes = Math.max(maxSweepBytes ?? 0, total);
      lowerBytes = Math.max(lowerBytes, largest(sample.processes), maxSimultaneousBytes ?? 0);
    }
    const coverage = lowerBytes > rssLimit ? Coverage.Exceeded : upperBytes === null ? Coverage.Incomplete
      : upperBytes <= rssLimit ? Coverage.Within : Coverage.Straddles;
    return { intervalNs: this.intervalNs, series: this.series, faults: this.faults, lifetimes, maxSimultaneousBytes,
      maxSweepBytes, lowerBytes, upperBytes, coverage };
  }
}
