import { checkAccepted, checkInput, Key } from './qualification-command.ts';
import { EvidenceKind, Failure, Findings, frozenPolicy, hasText, sha256, VerdictStatus, epoch } from './qualification-contract.ts';
import type { Manifest, ProductGuardPort } from './qualification-contract.ts';
import {
  checkDeclaration, checkLaunch, checkPhases, checkProductGuard, checkSamples, checkSerial, completedNs, timingFits,
} from './qualification-launch.ts';
import { ranks } from './report.ts';
import { count, Phase, Status } from './timing.ts';
import type { TimedEvent } from './timing.ts';
import { historyCheckpoints, HistoryMode } from './qualification-history-types.ts';
import type {
  HistoryAccounting, HistoryEntry, HistoryEvidence, HistoryLaunch, HistoryModeName, HistoryState, LegacyHistoryEvidence,
} from './qualification-history-types.ts';

const legacySource = 'af1c08098cf119bb4981729721714a4b9948dbcb6b5fff21cb0f45f06ad1f7ea';
const legacyToggled = '58bb119c35513a451d24dc20ef0e9031ec85b35bfc919d263e7e5d9868909cb5';

export interface HistoryRequirement {
  mode: HistoryModeName;
  bytes: number;
  order: number;
  sourceDigest: string;
  toggledDigest: string | null;
}

interface HistoryProgress {
  state: HistoryState;
  accounting: HistoryAccounting;
  timings: number[];
  receipts: Set<string>;
  recordIds: Set<string>;
}

function sameState(a: HistoryState, b: HistoryState) {
  return a.retained === b.retained && a.head === b.head && a.bytes === b.bytes && a.cursor === b.cursor
    && a.sourceDigest === b.sourceDigest && a.editedDigest === b.editedDigest && a.registerDigest === b.registerDigest;
}

function checkRecovered(findings: Findings, item: HistoryLaunch, prior: HistoryProgress, expected: number) {
  const { state, accounting, replayedRecords, derivedGenesisExecutions, recordIds } = item.recovered;
  const ordered = Array.from(prior.recordIds);
  findings.require(Array.isArray(recordIds) && recordIds.length === expected && ordered.length === expected
    && ordered.every((id, index) => id === recordIds[index]), Failure.History);
  findings.require(state.retained === expected && sameState(state, prior.state), Failure.History);
  findings.require(count(accounting.walBytes) && count(accounting.cumulativeLogicalWrites)
    && accounting.walBytes === prior.accounting.walBytes
    && accounting.cumulativeLogicalWrites === prior.accounting.cumulativeLogicalWrites
    && replayedRecords === expected && derivedGenesisExecutions === expected * (expected + 1) / 2, Failure.Ledger);
}

function checkState(findings: Findings, state: HistoryState, requirement: HistoryRequirement, ordinal: number) {
  const toggled = requirement.mode === HistoryMode.Toggle && ordinal % 2 !== 0;
  const moving = requirement.mode === HistoryMode.Motion;
  const edited = toggled ? requirement.toggledDigest : requirement.sourceDigest;
  findings.require(state.retained === ordinal && hasText(state.head) && state.bytes === requirement.bytes
    && state.cursor === (moving ? ordinal % 2 : 0) && sha256(state.registerDigest)
    && state.sourceDigest === requirement.sourceDigest && sha256(state.sourceDigest)
    && state.editedDigest === edited && sha256(state.editedDigest), Failure.History);
}

interface EntryCheck {
  entry: HistoryEntry;
  row: TimedEvent;
  ordinal: number;
}

function checkEntry(findings: Findings, item: EntryCheck, requirement: HistoryRequirement, progress: HistoryProgress) {
  const { entry, row, ordinal } = item;
  const { accounting, state, command, recordId } = entry;
  const initialFindings = findings.issues.length;
  const moving = requirement.mode === HistoryMode.Motion;
  const input = moving ? (ordinal % 2 ? Key.Right : Key.Left) : Key.Toggle;
  checkInput(findings, command, row, { input, entryFrames: 0 });
  const time = completedNs(row);
  if (time === null || accounting === null || state === null) {
    findings.require(false, Failure.Sample);
    return;
  }
  checkAccepted(findings, command, progress.receipts);
  checkState(findings, state, requirement, ordinal);
  const expectedHead = moving ? state.head === progress.state.head : state.head !== progress.state.head;
  findings.require(entry.predecessor === progress.state.head && expectedHead, Failure.History);
  findings.require(count(accounting.walBytes) && count(accounting.cumulativeLogicalWrites)
    && accounting.walBytes > progress.accounting.walBytes
    && accounting.cumulativeLogicalWrites === progress.accounting.cumulativeLogicalWrites + accounting.walBytes, Failure.Ledger);
  findings.require(recordId !== null && sha256(recordId) && !progress.recordIds.has(recordId), Failure.Ledger);
  if (findings.issues.length !== initialFindings || !recordId) return false;
  progress.recordIds.add(recordId);
  progress.state = state;
  progress.accounting = accounting;
  progress.timings.push(time);
  return true;
}

function checkpoint(item: HistoryLaunch, accepted: number, timings: readonly number[]) {
  const firstTen = ranks(timings.slice(0, frozenPolicy.tailSamples));
  const lastTen = ranks(timings.slice(-frozenPolicy.tailSamples));
  const { state, accounting, replayedRecords, derivedGenesisExecutions } = item.recovered;
  return {
    accepted, state, accounting, replayedRecords, derivedGenesisExecutions,
    distributionNs: ranks([...timings]), firstTenNs: firstTen, lastTenNs: lastTen,
    reopenNs: completedNs(item.launch.report.rows[0]), verification: item.launch.report.verification,
  };
}

function checkHistorySegment(findings: Findings, item: HistoryLaunch, options: HistoryRequirement, retained: number) {
  const commandPhase = options.mode === HistoryMode.Toggle ? Phase.Toggle : Phase.Navigation;
  const opening = retained === 0 ? Phase.ColdImport : Phase.Reopen;
  const next = historyCheckpoints.find(n => n > retained) ?? retained;
  const planned = Array.from({ length: next - retained }, () => commandPhase);
  const { report } = item.launch;
  checkPhases(findings, report, [opening, ...planned, Phase.Shutdown]);
  checkSamples(findings, report);
  findings.require(item.entries.length === planned.length, Failure.History);
}

function observeHistorySegment(findings: Findings, item: HistoryLaunch, options: HistoryRequirement, progress: HistoryProgress) {
  const firstOrdinal = progress.state.retained + 1;
  const wanted = options.mode === HistoryMode.Toggle ? Phase.Toggle : Phase.Navigation;
  const rows = item.launch.report.rows;
  let lastFrame = rows[0]?.frameNs;
  for (const [index, entry] of item.entries.entries()) {
    const ordinal = firstOrdinal + index;
    const row = rows[index + 1];
    const located = findings.at(ordinal);
    if (!entry || !row || row.phase !== wanted || lastFrame == null || row.dispatchNs === null
      || row.dispatchNs < lastFrame || !timingFits(row, index + 2)) {
      located.require(false, Failure.Sample);
      return false;
    }
    if (!checkEntry(located, { entry, row, ordinal }, options, progress)) return false;
    lastFrame = row.frameNs;
  }
  return true;
}

function firstOutcome(history: HistoryEvidence, accepted: number, predicate: (row: TimedEvent) => boolean) {
  for (const item of history.launches) {
    const row = item?.launch.report.rows.find(candidate => candidate && predicate(candidate));
    if (!item || !row) continue;
    const entry = item.entries.find(attempt => attempt?.command.row === row.ordinal) ?? null;
    const preceding = item.recovered.state.retained + Math.max(0, row.ordinal - 2);
    return { processId: item.launch.processId, row, entry, openingCheckpoint: item.recovered, acceptedBefore: Math.min(accepted, preceding) };
  }
  return null;
}

export const FailureRecovery = Object.freeze({
  Proven: 'proven', Missing: 'missing', Unqualified: 'unqualified', NotRequired: 'not-required',
});

interface FailurePrefix {
  progress: HistoryProgress | null;
  failed: HistoryLaunch | undefined;
  required: boolean;
}

function inspectFailureRecovery(findings: Findings, check: HistoryCheck, prefix: FailurePrefix) {
  const item = check.history.failureRecovery;
  if (!item) {
    findings.require(!prefix.required, Failure.RecoveryMissing);
    return { status: prefix.required ? FailureRecovery.Missing : FailureRecovery.NotRequired, prefix: null };
  }
  const initialFindings = findings.issues.length;
  const { progress, failed } = prefix;
  const end = failed && epoch(failed.launch.endNs), begin = epoch(item.launch.beginNs);
  findings.require(prefix.required && item.realm === check.history.realm && item.entries.length === 0
    && end != null && begin !== null && begin > end && item.launch.processId !== failed?.launch.processId
    && item.launch.report.digest !== failed?.launch.report.digest, Failure.Recovery);
  if (check.manifest.kind === EvidenceKind.Product) checkProductGuard(findings, item.launch, check.productGuard);
  checkLaunch(findings, item.launch, check.manifest, { ...check.requirement, opening: Phase.Reopen });
  checkPhases(findings, item.launch.report, [Phase.Reopen, Phase.Shutdown]);
  checkSamples(findings, item.launch.report);
  if (progress) checkRecovered(findings, item, progress, progress.timings.length);
  else findings.require(false, Failure.Recovery);
  return { status: initialFindings === findings.issues.length ? FailureRecovery.Proven : FailureRecovery.Unqualified,
    prefix: progress && item.recovered.state.retained === progress.timings.length
      ? checkpoint(item, progress.timings.length, progress.timings) : null };
}

interface HistoryCheck {
  history: HistoryEvidence;
  manifest: Manifest;
  requirement: HistoryRequirement;
  productGuard: ProductGuardPort | undefined;
}

export function checkHistory(findings: Findings, check: HistoryCheck) {
  const { history, manifest, requirement } = check;
  findings.require(!history.stopped, Failure.Guard);
  const starting = history.launches[0]?.recovered;
  const checkpoints: ReturnType<typeof checkpoint>[] = [];
  findings.require(starting !== undefined && hasText(history.realm) && history.launches.length === historyCheckpoints.length + 1, Failure.History);
  const progress = starting ? { state: starting.state, accounting: starting.accounting, timings: [], receipts: new Set<string>(), recordIds: new Set<string>() } : null;
  let finalObserved: HistoryLaunch | undefined;
  if (progress) {
    for (const [index, item] of history.launches.entries()) {
      const retained = index === 0 ? 0 : historyCheckpoints[index - 1];
      const segment = findings.at(index);
      segment.require(retained !== undefined && !!item, Failure.History);
      if (retained === undefined || !item) break;
      finalObserved = item;
      const beforeOpen = findings.issues.length;
      segment.require(item.realm === history.realm, Failure.History);
      checkRecovered(segment, item, progress, retained);
      checkState(segment, item.recovered.state, requirement, retained);
      const recovered = beforeOpen === findings.issues.length;
      checkLaunch(segment, item.launch, manifest, { opening: retained ? Phase.Reopen : Phase.ColdImport,
        bytes: requirement.bytes, order: requirement.order });
      if (retained) {
        const result = checkpoint(item, retained, progress.timings);
        checkpoints.push(result);
        const latency = [result.distributionNs?.p95, result.firstTenNs?.p95, result.lastTenNs?.p95];
        segment.require(progress.timings.length === retained && latency.every(p => p !== undefined && p <= frozenPolicy.keyP95Ns),
          Failure.KeyLatency);
      }
      // A completed but slow open fails the time target. Preserve the later
      // diagnostic samples when the opening itself was verified.
      const first = item.launch.report.rows[0];
      const openingFault = !first || first.phase !== (retained ? Phase.Reopen : Phase.ColdImport)
        || completedNs(first) === null || (!retained && item.launch.report.emptyJimCache !== true)
        || findings.issues.slice(beforeOpen).some(issue => issue.code === Failure.SourceIO
          || issue.code === Failure.Reference || issue.code === Failure.Identity);
      if (!recovered || openingFault) break;
      checkHistorySegment(segment, item, requirement, retained);
      const observed = observeHistorySegment(segment, item, requirement, progress);
      const next = historyCheckpoints[index] ?? frozenPolicy.acceptedHistory;
      if (!observed || progress.timings.length !== next || item.launch.report.rows.some(row => row.status !== Status.Complete)) break;
    }
  }
  const timings = progress?.timings ?? [];
  const firstRefusal = firstOutcome(history, timings.length, row => row.status === Status.Refused);
  const firstFailure = firstOutcome(history, timings.length, row => row.status !== Status.Complete);
  const failureRecovery = inspectFailureRecovery(findings.at('failure-recovery'), check, { progress, failed: finalObserved,
    required: history.stopped === true || firstFailure !== null || timings.length < frozenPolicy.acceptedHistory });
  return {
    checkpoints, accepted: timings.length,
    selectedLatenciesNs: [1, ...historyCheckpoints.slice(1)].map(ordinal => ({ ordinal, latencyNs: timings[ordinal - 1] ?? null })),
    firstRefusal, firstFailure, failureRecovery,
  };
}

export function historyLaunches(history: HistoryEvidence) {
  const launches = history.launches.flatMap(item => item ? [item.launch] : []);
  if (history.failureRecovery) launches.push(history.failureRecovery.launch);
  return launches;
}

export function judgeLegacyHistory(evidence: LegacyHistoryEvidence, productGuard?: ProductGuardPort) {
  const findings = new Findings();
  checkDeclaration(findings, evidence.policy, evidence.manifest);
  checkSerial(findings.at('launches'), evidence.manifest, historyLaunches(evidence), productGuard);
  const result = checkHistory(findings.at('history'), { history: evidence, manifest: evidence.manifest, productGuard,
    requirement: { mode: HistoryMode.Toggle, bytes: frozenPolicy.legacyBytes, order: 1,
      sourceDigest: legacySource, toggledDigest: legacyToggled } });
  const passing = evidence.manifest.kind === EvidenceKind.Product ? VerdictStatus.LegacyPassed : VerdictStatus.LegacyFixturePassed;
  return { version: frozenPolicy.version, status: findings.issues.length ? VerdictStatus.Unqualified : passing,
    policy: evidence.policy, manifest: evidence.manifest, raw: evidence, ...result, issues: findings.issues };
}
