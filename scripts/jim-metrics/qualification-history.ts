import { checkAccepted, checkInput, Key } from './qualification-command.ts';
import { EvidenceKind, Failure, Findings, frozenPolicy, hasText, sha256, VerdictStatus } from './qualification-contract.ts';
import type { Manifest } from './qualification-contract.ts';
import {
  checkDeclaration, checkLaunch, checkPhases, checkSamples, checkSerial, completedNs, LaunchMode,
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
}

function sameState(a: HistoryState, b: HistoryState) {
  return a.retained === b.retained && a.head === b.head && a.bytes === b.bytes && a.cursor === b.cursor
    && a.sourceDigest === b.sourceDigest && a.editedDigest === b.editedDigest && a.registerDigest === b.registerDigest;
}

function checkRecovered(findings: Findings, item: HistoryLaunch, prior: HistoryProgress, expected: number) {
  const { state, accounting, replayedRecords, derivedGenesisExecutions } = item.recovered;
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
  const { accounting, state, command } = entry;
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
  progress.state = state;
  progress.accounting = accounting;
  progress.timings.push(time);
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
  for (const [index, entry] of item.entries.entries()) {
    const ordinal = firstOrdinal + index;
    const row = item.launch.report.rows[index + 1];
    if (row) checkEntry(findings.at(ordinal), { entry, row, ordinal }, options, progress);
    else findings.at(ordinal).require(false, Failure.Sample);
  }
}

function firstOutcome(history: HistoryEvidence, predicate: (row: TimedEvent) => boolean) {
  for (const item of history.launches) {
    const row = item.launch.report.rows.find(predicate);
    if (!row) continue;
    const entry = item.entries.find(attempt => attempt.command.row === row.ordinal) ?? null;
    const observedBefore = item.entries.filter(attempt => attempt.command.row < row.ordinal && attempt.state !== null).length;
    return { processId: item.launch.processId, row, entry, checkpoint: item.recovered,
      acceptedBefore: item.recovered.state.retained + observedBefore };
  }
  return null;
}

interface HistoryCheck {
  history: HistoryEvidence;
  manifest: Manifest;
  requirement: HistoryRequirement;
}

export function checkHistory(findings: Findings, check: HistoryCheck) {
  const { history, manifest, requirement } = check;
  const starting = history.launches[0]?.recovered;
  const checkpoints: ReturnType<typeof checkpoint>[] = [];
  findings.require(starting !== undefined && hasText(history.realm) && history.launches.length === historyCheckpoints.length + 1, Failure.History);
  const progress = starting ? { state: starting.state, accounting: starting.accounting, timings: [], receipts: new Set<string>() } : null;
  if (progress) {
    checkState(findings, progress.state, requirement, 0);
    for (const [index, item] of history.launches.entries()) {
      const retained = index === 0 ? 0 : historyCheckpoints[index - 1];
      const segment = findings.at(index);
      if (retained === undefined) break;
      segment.require(item.realm === history.realm, Failure.History);
      checkLaunch(segment, item.launch, manifest, { opening: retained ? Phase.Reopen : Phase.ColdImport,
        bytes: requirement.bytes, order: requirement.order, mode: LaunchMode.Positive });
      checkRecovered(segment, item, progress, retained);
      if (retained) {
        const result = checkpoint(item, retained, progress.timings);
        checkpoints.push(result);
        const latency = [result.distributionNs?.p95, result.firstTenNs?.p95, result.lastTenNs?.p95];
        segment.require(progress.timings.length === retained && latency.every(p => p !== undefined && p <= frozenPolicy.keyP95Ns),
          Failure.KeyLatency);
      }
      checkHistorySegment(segment, item, requirement, retained);
      observeHistorySegment(segment, item, requirement, progress);
    }
  }
  const timings = progress?.timings ?? [];
  return {
    checkpoints, accepted: timings.length,
    selectedLatenciesNs: [1, ...historyCheckpoints.slice(1)].map(ordinal => ({ ordinal, latencyNs: timings[ordinal - 1] ?? null })),
    firstRefusal: firstOutcome(history, row => row.status === Status.Refused),
    firstFailure: firstOutcome(history, row => row.status !== Status.Complete),
  };
}

export function judgeLegacyHistory(evidence: LegacyHistoryEvidence) {
  const findings = new Findings();
  checkDeclaration(findings, evidence.policy, evidence.manifest);
  checkSerial(findings.at('launches'), evidence.manifest, evidence.launches.map(item => item.launch));
  const result = checkHistory(findings.at('history'), { history: evidence, manifest: evidence.manifest,
    requirement: { mode: HistoryMode.Toggle, bytes: frozenPolicy.legacyBytes, order: 1,
      sourceDigest: legacySource, toggledDigest: legacyToggled } });
  const passing = evidence.manifest.kind === EvidenceKind.Product ? VerdictStatus.LegacyPassed : VerdictStatus.LegacyFixturePassed;
  return { version: frozenPolicy.version, status: findings.issues.length ? VerdictStatus.Unqualified : passing,
    policy: evidence.policy, manifest: evidence.manifest, raw: evidence, ...result, issues: findings.issues };
}
