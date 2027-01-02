import { checkAccepted, checkInput, Key, proofTotal } from './qualification-command.ts';
import { epoch, Failure, frozenPolicy, Obstruction } from './qualification-contract.ts';
import type { CommandProof, Findings, Launch } from './qualification-contract.ts';
import { checkLaunch, checkPhases, checkSamples } from './qualification-launch.ts';
import { recoveryMatches } from './qualification-mixed.ts';
import type { RecoveryFrame, RunRequirement } from './qualification-mixed.ts';
import { ranks } from './report.ts';
import { count, Phase, Status } from './timing.ts';

const cycle = Object.freeze([Key.Toggle, Key.Right, Key.Toggle, Key.Left]);
const overloadKeys = cycle.length;

export interface OverloadRefusal {
  command: CommandProof;
  intendedNs: number;
  visibleNs: number;
}

interface WaitingInterval { wake: number; dispatch: number }

function waitingAt(intervals: readonly WaitingInterval[], time: number) {
  return intervals.filter(item => item.wake <= time && time < item.dispatch).length;
}

function peakWaiting(intervals: readonly WaitingInterval[]) {
  return intervals.reduce((peak, item) => Math.max(peak, waitingAt(intervals, item.wake)), 0);
}

export interface CadenceEvidence {
  paced: Launch;
  reopened: Launch;
  overload: Launch;
  overloadRealm: string;
  before: RecoveryFrame;
  after: RecoveryFrame;
  commands: readonly CommandProof[];
  overloadCommands: readonly CommandProof[];
  overloadWakeNs: readonly number[];
  overloadRefusal: OverloadRefusal;
  coalesced: number;
  dropped: number;
  unmatchedFrames: number;
  outstandingPeak: number;
  outstandingFinal: number;
  queuedFinal: number;
  queuedPeak: number;
  wakeNs: readonly number[];
}

function scheduled(index: number) {
  const input = cycle.at(index % cycle.length) ?? Key.Toggle;
  return { input, phase: input === Key.Toggle ? Phase.Toggle : Phase.Navigation, entryFrames: 0 };
}

function phases(length: number) {
  return Array.from({ length }, (_, index) => scheduled(index).phase);
}

function checkSlots(findings: Findings, evidence: CadenceEvidence) {
  const { paced, commands } = evidence;
  const firstNs = paced.report.rows[1]?.intendedNs;
  const end = epoch(paced.endNs), origin = epoch(paced.report.epochNs);
  findings.require(firstNs !== undefined && count(firstNs) && end !== null && origin !== null
    && end - origin >= BigInt(firstNs) + BigInt(frozenPolicy.cadenceRunNs), Failure.Cadence);
  findings.require(commands.length === frozenPolicy.cadenceKeys && evidence.wakeNs.length === frozenPolicy.cadenceKeys
    && count(evidence.queuedPeak) && evidence.queuedPeak <= 1 && evidence.outstandingPeak === 1
    && evidence.outstandingFinal === 0 && evidence.queuedFinal === 0 && evidence.dropped === 0
    && evidence.coalesced === 0 && evidence.unmatchedFrames === 0, Failure.Cadence);
  const receipts = new Set<string>();
  const waiting: WaitingInterval[] = [];
  const dispatch: number[] = [], intended: number[] = [], scheduling: number[] = [], queue: number[] = [];
  for (const [index, command] of commands.entries()) {
    const row = paced.report.rows[index + 1];
    const located = findings.at(index + 1);
    if (!row || !command) { located.require(false, Failure.Sample); continue; }
    checkInput(located, command, row, scheduled(index));
    checkAccepted(located, command, receipts);
    located.require(firstNs !== undefined && row.intendedNs === firstNs + index * frozenPolicy.cadenceIntervalNs, Failure.Cadence);
    const wake = evidence.wakeNs[index];
    if (wake !== undefined && count(wake) && wake >= row.intendedNs && row.dispatchNs !== null && wake <= row.dispatchNs) {
      scheduling.push(wake - row.intendedNs);
      queue.push(row.dispatchNs - wake);
      waiting.push({ wake, dispatch: row.dispatchNs });
    } else located.require(false, Failure.Cadence);
    if (row.status !== Status.Complete || row.frameNs === null || row.dispatchNs === null) continue;
    dispatch.push(row.frameNs - row.dispatchNs);
    intended.push(row.frameNs - row.intendedNs);
  }
  const queuePeak = peakWaiting(waiting);
  findings.require(queuePeak <= 1 && queuePeak === evidence.queuedPeak, Failure.Cadence);
  const p95 = ranks(intended)?.p95;
  findings.require(intended.length === frozenPolicy.cadenceKeys && p95 !== undefined && p95 <= frozenPolicy.keyP95Ns, Failure.KeyLatency);
  return { schedulingNs: ranks(scheduling), queueNs: ranks(queue), queuedPeak: queuePeak, dispatchToFrameNs: ranks(dispatch), intendedToFrameNs: ranks(intended),
    totals: proofTotal(commands) };
}

function checkOverload(findings: Findings, evidence: CadenceEvidence, requirement: RunRequirement) {
  const { overload, overloadCommands, overloadRefusal, overloadWakeNs } = evidence;
  checkLaunch(findings, overload, requirement.manifest, { ...requirement, opening: Phase.ColdImport });
  const accepted = overloadKeys - 1;
  checkPhases(findings, overload.report, [Phase.ColdImport, ...phases(accepted), Phase.Shutdown]);
  checkSamples(findings, overload.report);
  findings.require(overloadCommands.length === accepted && overloadWakeNs.length === overloadKeys, Failure.Negative);
  const first = overload.report.rows[1]?.intendedNs;
  const receipts = new Set<string>();
  const waiting: WaitingInterval[] = [];
  for (const [index, command] of overloadCommands.entries()) {
    const row = overload.report.rows[index + 1], wake = overloadWakeNs[index];
    const located = findings.at(index + 1);
    if (!row || !command) { located.require(false, Failure.Sample); continue; }
    checkInput(located, command, row, scheduled(index));
    checkAccepted(located, command, receipts);
    const planned = first === undefined ? null : first + index * frozenPolicy.cadenceIntervalNs;
    if (planned === null || row.intendedNs !== planned || wake === undefined || !count(wake)
      || wake < planned || row.dispatchNs === null || wake > row.dispatchNs) located.require(false, Failure.Negative);
    else waiting.push({ wake, dispatch: row.dispatchNs });
  }
  if (!overloadRefusal?.command) {
    findings.require(false, Failure.Sample);
    return { refused: 0, refusal: null, totals: proofTotal(overloadCommands) };
  }
  const refused = checkOverflow(findings, evidence, waiting);
  return { refused: refused ? 1 : 0, refusal: overloadRefusal, totals: proofTotal([...overloadCommands, overloadRefusal.command]) };
}

function checkOverflow(findings: Findings, evidence: CadenceEvidence, waiting: readonly WaitingInterval[]) {
  const { overload, overloadRefusal, overloadWakeNs } = evidence;
  const { visibleNs, intendedNs, command } = overloadRefusal;
  const refusedSlot = overloadKeys - 1;
  const wake = overloadWakeNs[refusedSlot];
  const first = overload.report.rows[1]?.intendedNs;
  const pending = overload.report.rows.slice(1, overloadKeys).filter(row => row.dispatchNs !== null
    && row.frameNs !== null && wake !== undefined && row.dispatchNs <= wake && visibleNs < row.frameNs);
  const planned = first === undefined ? null : first + refusedSlot * frozenPolicy.cadenceIntervalNs;
  const saturated = wake !== undefined && count(wake) && planned !== null && intendedNs === planned
    && wake >= planned && count(visibleNs) && visibleNs >= wake && pending.length === 1
    && peakWaiting(waiting) === 1 && waitingAt(waiting, wake) === 1 && waitingAt(waiting, visibleNs) === 1;
  const { input } = scheduled(refusedSlot);
  const visible = command.row === overloadKeys + 1 && command.input === input && command.inputKeys === input.length
    && command.inputBytes === input.length && command.entryFrames === 0 && command.obstruction === Obstruction.Overflow
    && command.ticks === 0 && command.receipt === null && command.invocations === 0 && command.invocationBytes === 0;
  findings.require(saturated && visible, Failure.Negative);
  return saturated && visible;
}

export function checkCadence(findings: Findings, evidence: CadenceEvidence, requirement: RunRequirement) {
  checkLaunch(findings.at('paced'), evidence.paced, requirement.manifest, { ...requirement, opening: Phase.ColdImport });
  checkLaunch(findings.at('reopen'), evidence.reopened, requirement.manifest, { ...requirement, opening: Phase.Reopen });
  checkPhases(findings, evidence.paced.report, [Phase.ColdImport, ...phases(frozenPolicy.cadenceKeys), Phase.Shutdown]);
  checkPhases(findings, evidence.reopened.report, [Phase.Reopen, Phase.Shutdown]);
  checkSamples(findings, evidence.paced.report);
  checkSamples(findings, evidence.reopened.report);
  findings.require(recoveryMatches(evidence.before, evidence.after, frozenPolicy.cadenceKeys, requirement), Failure.History);
  return { ...checkSlots(findings, evidence), overload: checkOverload(findings.at('overload'), evidence, requirement) };
}
