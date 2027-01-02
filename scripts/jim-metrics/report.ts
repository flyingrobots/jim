import { Phase, Status, count } from './timing.ts';
import type { PhaseName, TimedEvent } from './timing.ts';
import type { Memory } from './memory.ts';
import { Coverage } from './memory.ts';
import type { Receipt, Usage } from '../jim-scale-guard/trial.ts';
import { Outcome } from '../jim-scale-guard/trial.ts';

const percentileScale = 100;
export function ranks(values: number[]) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p: number) => sorted[Math.ceil(p * sorted.length / percentileScale) - 1];
  return { p50: at(50), p90: at(90), p95: at(95), p99: at(99), max: at(100) };
}
export function summarize(rows: TimedEvent[], phase: PhaseName) {
  const events = rows.filter(row => row.phase === phase);
  const dispatch: number[] = [], intended: number[] = [], queue: number[] = [];
  for (const row of events) {
    if (row.dispatchNs === null) continue;
    queue.push(row.dispatchNs - row.intendedNs);
    if (row.status !== Status.Complete || row.frameNs === null) continue;
    dispatch.push(row.frameNs - row.dispatchNs);
    intended.push(row.frameNs - row.intendedNs);
  }
  return { phase, total: events.length, complete: dispatch.length, queueNs: ranks(queue),
    dispatchToFrameNs: ranks(dispatch), intendedToFrameNs: ranks(intended) };
}
export interface RunInfo {
  revision: string; hostClass: string; toolchain: string; runOrder: number; seed: number; workloadBytes: number;
  freshProcess: boolean; emptyJimCache: boolean; osCache: string;
}
export interface Verification { beginNs: number; endNs: number; readBytes: number }
export interface Proof {
  expectedPhases: readonly PhaseName[]; guard: Receipt; digest: string; rows: TimedEvent[]; memory: ReturnType<Memory['result']>; usage: Usage[];
  backpressure: number[]; verification: Verification | null; errors: string[]; epochNs: string;
}
function verifiedReopen(rows: TimedEvent[], io: Verification | null, info: RunInfo) {
  const opens = rows.filter(row => row.phase === Phase.Reopen);
  if (!opens.length) return io === null;
  const row = opens[0];
  return opens.length === 1 && info.freshProcess && row && row.dispatchNs !== null && row.frameNs !== null && io
    && [io.beginNs, io.endNs, io.readBytes].every(count) && row.dispatchNs <= io.beginNs
    && io.beginNs <= io.endNs && io.endNs <= row.frameNs && io.readBytes >= info.workloadBytes;
}
export function measureReport(info: RunInfo, proof: Proof) {
  const { rows, verification, usage, guard, errors } = proof;
  const runInfo = [info.revision, info.hostClass, info.osCache, info.toolchain].every(v => v?.trim())
    && [info.seed, info.workloadBytes, info.runOrder].every(count)
    && typeof info.freshProcess === 'boolean' && typeof info.emptyJimCache === 'boolean';
  const phases = Object.values(Phase).map(phase => summarize(rows, phase));
  const measured = usage.length > 1;
  const observedScratchPeakBytes = measured ? Math.max(...usage.map(u => u.data - u.logs)) : null;
  const observedLogPeakBytes = measured ? Math.max(...usage.map(u => u.logs)) : null;
  const ordered = proof.expectedPhases?.length === rows.length
    && rows.every((r, i) => r.ordinal === i + 1 && r.phase === proof.expectedPhases[i]);
  const valid = Boolean(ordered && runInfo && guard.outcome === Outcome.Completed && !guard.timedOut && guard.exit?.quiescent && measured && !errors.length
    && rows.length && rows.every(r => r.status === Status.Complete) && verifiedReopen(rows, verification, info)
    && proof.memory.coverage === Coverage.Within);
  return { version: 'jim-terminal-metrics/1', ...info, ...proof, phases, observedScratchPeakBytes, observedLogPeakBytes, valid };
}

export interface CalibrationClass { phase: PhaseName; expected: number; maxIntendedNs: number }
export function calibrate(rows: TimedEvent[], classes: CalibrationClass[]) {
  if (!classes.length || new Set(classes.map(c => c.phase)).size !== classes.length) return false;
  return rows.length === classes.reduce((n, c) => n + c.expected, 0) && classes.every(c => {
    if (!count(c.expected) || c.expected < 1 || !count(c.maxIntendedNs)) return false;
    const observed = summarize(rows, c.phase);
    return observed.total === c.expected && observed.complete === c.expected
      && observed.intendedToFrameNs?.max !== undefined && observed.intendedToFrameNs.max <= c.maxIntendedNs;
  });
}
