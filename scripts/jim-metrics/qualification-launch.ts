import { GuardReason, Outcome, usageWithinBudget } from '../jim-scale-guard/trial.ts';
import { Coverage, Memory } from './memory.ts';
import { summarize } from './report.ts';
import { count, Phase, Status, TimingFault } from './timing.ts';
import type { PhaseName, TimedEvent } from './timing.ts';
import {
  epoch, EvidenceKind, Failure, frozenPolicy, hasText, hostLabel, referenceHost, sha256, toolchainLabel, versionPin,
} from './qualification-contract.ts';
import type { Findings, Launch, Manifest, PolicyDeclaration, TerminalReport } from './qualification-contract.ts';

export type OpeningPhase = typeof Phase.ColdImport | typeof Phase.Reopen;

function sameDeclaration(received: object, expected: object) {
  const entries = Object.entries(received);
  const required = Object.entries(expected);
  return entries.length === required.length && required.every(([key, expectedValue]) =>
    entries.some(([actualKey, actualValue]) => key === actualKey && Object.is(actualValue, expectedValue)));
}

export function checkDeclaration(findings: Findings, policy: PolicyDeclaration, manifest: Manifest) {
  findings.require(sameDeclaration(policy, frozenPolicy), Failure.Policy);
  findings.require(sameDeclaration(manifest.reference, referenceHost) && hasText(manifest.machineId)
    && [EvidenceKind.Product, EvidenceKind.Fixture].includes(manifest.kind) && epoch(manifest.frozenNs) !== null, Failure.Reference);
  findings.require(versionPin(manifest.revision) && versionPin(manifest.echoPin)
    && sha256(manifest.cliSha256) && sha256(manifest.hostSha256) && sha256(manifest.runtimeDigest) && hasText(manifest.release), Failure.Identity);
}

export function checkSerial(findings: Findings, manifest: Manifest, launches: readonly Launch[]) {
  let last = epoch(manifest.frozenNs);
  const processes = new Set<string>();
  const guards = new Set<string>();
  for (const item of launches) {
    const path = findings.at(item.processId);
    const begin = epoch(item.beginNs), end = epoch(item.endNs), origin = epoch(item.report.epochNs);
    path.require(last !== null && begin !== null && end !== null && origin !== null
      && begin > last && end > begin && origin >= begin && origin < end, Failure.Serial);
    path.require(hasText(item.processId) && !processes.has(item.processId)
      && sha256(item.report.digest) && !guards.has(item.report.digest), Failure.Identity);
    processes.add(item.processId);
    guards.add(item.report.digest);
    last = end;
  }
}

function checkMemory(findings: Findings, report: TerminalReport) {
  const { memory } = report;
  findings.require(memory.lifetimes.pids.length === 2, Failure.MemoryIncomplete);
  if (!count(memory.intervalNs) || !memory.intervalNs || memory.faults.length) {
    findings.require(false, Failure.MemoryIncomplete);
    return;
  }
  const derived = new Memory(memory.intervalNs);
  for (const sample of memory.series) derived.sample(sample);
  const verified = derived.result(memory.lifetimes);
  const issue = new Map([
    [Coverage.Within, null],
    [Coverage.Exceeded, Failure.MemoryExceeded],
    [Coverage.Straddles, Failure.MemoryUncertain],
    [Coverage.Incomplete, Failure.MemoryIncomplete],
  ]).get(verified.coverage);
  if (issue) findings.require(false, issue);
  findings.require(memory.coverage === verified.coverage && memory.lowerBytes === verified.lowerBytes
    && memory.upperBytes === verified.upperBytes, Failure.MemoryIncomplete);
}

export function completedNs(row: TimedEvent | undefined) {
  if (row?.status !== Status.Complete || row.dispatchNs === null || row.frameNs === null) return null;
  return row.frameNs - row.dispatchNs;
}

function timingFits(row: TimedEvent, ordinal: number) {
  if (row.ordinal !== ordinal || !count(row.intendedNs) || row.decidedNs === null || !count(row.decidedNs)) return false;
  if (row.dispatchNs === null) return row.status === Status.Missed && row.frameNs === null && row.decidedNs >= row.intendedNs;
  if (!count(row.dispatchNs) || row.dispatchNs < row.intendedNs || row.decidedNs < row.dispatchNs) return false;
  if (row.status === Status.Complete || row.status === Status.Refused) return row.frameNs === row.decidedNs;
  return row.frameNs === null;
}

function checkSourceIo(findings: Findings, report: TerminalReport) {
  const first = report.rows[0];
  const io = report.verification;
  findings.require(first !== undefined && first.dispatchNs !== null && first.frameNs !== null
    && io !== null && [io.beginNs, io.endNs, io.readBytes].every(count)
    && io.beginNs >= first.dispatchNs && io.endNs > io.beginNs && io.endNs <= first.frameNs
    && io.readBytes >= report.workloadBytes, Failure.SourceIO);
}

export const LaunchMode = Object.freeze({ Positive: 'positive', Overload: 'overload' });
export interface LaunchRequirement {
  opening: OpeningPhase;
  bytes: number;
  order: number;
  mode: typeof LaunchMode[keyof typeof LaunchMode];
}

function checkGuard(findings: Findings, report: TerminalReport, requirement: LaunchRequirement) {
  const { guard, usage } = report;
  const normal = guard.outcome === Outcome.Completed && guard.exit?.code === 0 && guard.exit.signal === null;
  const stopped = requirement.mode === LaunchMode.Overload && guard.outcome === Outcome.Stopped && guard.reason === GuardReason.Cancelled;
  const schedulingOnly = stopped && report.errors.length === 1 && report.errors[0] === TimingFault.UnfinishedSchedule;
  findings.require((normal || stopped) && !guard.timedOut && guard.exit?.quiescent === true && guard.initial !== null && guard.final !== null
    && (report.errors.length === 0 || schedulingOnly) && usage.length >= 2 && Number.isFinite(guard.elapsedMs) && guard.elapsedMs >= 0, Failure.Guard);
  const { initial, final } = guard;
  findings.require(initial !== null && final !== null && usage[0]?.measuredMs === initial.measuredMs
    && usage.at(-1)?.measuredMs === final.measuredMs && usage.every(sample => usageWithinBudget(sample, sample.measuredMs)), Failure.Guard);
}

function checkClock(findings: Findings, item: Launch) {
  const { report } = item;
  const origin = epoch(report.epochNs), end = epoch(item.endNs);
  let previousIntended = 0;
  for (const [index, row] of report.rows.entries()) {
    const observed = row.decidedNs;
    findings.at(row.ordinal).require(timingFits(row, index + 1) && row.intendedNs >= previousIntended
      && observed !== null && count(observed) && origin !== null && end !== null && origin + BigInt(observed) <= end, Failure.Timing);
    previousIntended = row.intendedNs;
  }
}

export function checkLaunch(findings: Findings, item: Launch, manifest: Manifest, requirement: LaunchRequirement) {
  const { report } = item;
  findings.require(item.machineId === manifest.machineId && item.hostSha256 === manifest.hostSha256
    && item.cliSha256 === manifest.cliSha256 && report.revision === manifest.revision && item.runtimeDigest === manifest.runtimeDigest
    && item.audit.kind === manifest.kind && item.audit.guardDigest === report.digest
    && item.audit.echoPin === manifest.echoPin && item.audit.release === manifest.release, Failure.Identity);
  findings.require(report.hostClass === hostLabel && report.toolchain === toolchainLabel && report.osCache === referenceHost.osCache
    && report.seed === frozenPolicy.seed && report.workloadBytes === requirement.bytes && report.runOrder === requirement.order
    && report.freshProcess === true, Failure.Reference);
  checkGuard(findings, report, requirement);
  checkMemory(findings, report);
  checkClock(findings, item);
  const first = report.rows[0];
  const duration = completedNs(first);
  if (requirement.opening === Phase.Reopen) {
    findings.require(first?.phase === Phase.Reopen && duration !== null && duration <= frozenPolicy.reopenNs, Failure.Reopen);
    checkSourceIo(findings, report);
  } else {
    findings.require(first?.phase === Phase.ColdImport && duration !== null && duration <= frozenPolicy.importNs
      && report.emptyJimCache === true, Failure.Import);
  }
}

export function checkPhases(findings: Findings, report: TerminalReport, expected: readonly PhaseName[]) {
  findings.require(report.rows.length === expected.length && report.rows.every((row, i) => row.phase === expected[i]), Failure.Schedule);
  const declared = report.expectedPhases;
  findings.require(Array.isArray(declared) && declared.length === expected.length && declared.every((phase, i) => phase === expected[i]), Failure.Schedule);
}

export function checkSamples(findings: Findings, report: TerminalReport) {
  let lastFrame = 0;
  for (const row of report.rows) {
    findings.at(row.ordinal).require(row.status === Status.Complete && row.frameNs !== null, Failure.Sample);
    findings.at(row.ordinal).require(row.dispatchNs !== null && row.dispatchNs >= lastFrame, Failure.Timing);
    lastFrame = row.frameNs ?? lastFrame;
  }
}

export function checkP95(findings: Findings, rows: TimedEvent[], phase: PhaseName) {
  const result = summarize(rows, phase);
  const p95 = result.dispatchToFrameNs?.p95;
  findings.require(p95 !== undefined && p95 <= frozenPolicy.keyP95Ns, Failure.KeyLatency);
  return result;
}
