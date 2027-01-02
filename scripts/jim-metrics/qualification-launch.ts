import { ceilings, Outcome, usageWithinLimits } from '../jim-scale-guard/trial.ts';
import { Coverage, Memory } from './memory.ts';
import { summarize } from './report.ts';
import { count, Phase, Status } from './timing.ts';
import type { PhaseName, TimedEvent } from './timing.ts';
import {
  epoch, EvidenceKind, Failure, frozenPolicy, hasText, hostLabel, referenceHost, sha256, toolchainLabel, versionPin,
} from './qualification-contract.ts';
import type { Findings, Launch, Manifest, PolicyDeclaration, ProductGuardPort, TerminalReport } from './qualification-contract.ts';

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

export function checkProductGuard(findings: Findings, item: Launch, port: ProductGuardPort | undefined) {
  const evidence = port?.inspect(item.report);
  findings.require(evidence !== undefined && evidence !== null && evidence.digest === item.report.digest
    && evidence.timedOut === false && evidence.elapsedMs === item.report.guard.elapsedMs
    && evidence.cliSha256 === item.cliSha256 && evidence.hostSha256 === item.hostSha256
    && evidence.runtimeDigest === item.runtimeDigest && evidence.phases.length === item.report.expectedPhases.length
    && evidence.phases.every((phase, index) => phase === item.report.expectedPhases[index]), Failure.Identity);
}

export function checkSerial(findings: Findings, manifest: Manifest, launches: readonly Launch[], port?: ProductGuardPort) {
  let last = epoch(manifest.frozenNs);
  const processes = new Set<string>();
  const guards = new Set<string>();
  for (const item of launches) {
    const path = findings.at(item.processId);
    if (manifest.kind === EvidenceKind.Product) checkProductGuard(path, item, port);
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

export function timingFits(row: TimedEvent, ordinal: number) {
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

export interface LaunchRequirement {
  opening: OpeningPhase;
  bytes: number;
  order: number;
}

function checkGuard(findings: Findings, item: Launch) {
  const { guard, usage, rows, epochNs } = item.report;
  const normal = guard.outcome === Outcome.Completed && guard.exit?.code === 0 && guard.exit.signal === null;
  const origin = epoch(epochNs), end = epoch(item.endNs);
  const startOfFrames = rows[0]?.dispatchNs;
  const endOfFrames = rows.at(-1)?.decidedNs;
  const nsPerMs = 1_000_000;
  findings.require(normal && guard.timedOut === false && guard.exit?.quiescent === true
    && item.report.errors.length === 0 && usage.length >= 2 && Number.isFinite(guard.elapsedMs)
    && guard.elapsedMs > 0 && guard.elapsedMs < ceilings.durationMs && origin !== null && end !== null
    && guard.elapsedMs <= Number(end - origin) / nsPerMs && startOfFrames != null && endOfFrames != null
    && (endOfFrames - startOfFrames) / nsPerMs <= guard.elapsedMs, Failure.Guard);
  const { initial, final } = guard;
  findings.require(initial !== null && final !== null && usage[0]?.measuredMs === initial.measuredMs
    && usage.at(-1)?.measuredMs === final.measuredMs && final.measuredMs - initial.measuredMs <= guard.elapsedMs
    && usage.every((sample, index) => usageWithinLimits(sample) && Number.isFinite(sample.measuredMs)
      && sample.measuredMs >= (usage[index - 1]?.measuredMs ?? 0)), Failure.Guard);
}

function checkClock(findings: Findings, item: Launch) {
  const { report } = item;
  const origin = epoch(report.epochNs), end = epoch(item.endNs);
  let previousIntended = 0;
  for (const [index, row] of report.rows.entries()) {
    if (!row) { findings.at(index + 1).require(false, Failure.Sample); continue; }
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
  checkGuard(findings, item);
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
  findings.require(report.rows.length === expected.length && expected.every((phase, i) => report.rows[i]?.phase === phase), Failure.Schedule);
  const declared = report.expectedPhases;
  findings.require(Array.isArray(declared) && declared.length === expected.length && expected.every((phase, i) => declared[i] === phase), Failure.Schedule);
}

export function checkSamples(findings: Findings, report: TerminalReport) {
  let lastFrame = 0;
  for (const [index, row] of report.rows.entries()) {
    if (!row) { findings.at(index + 1).require(false, Failure.Sample); continue; }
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
