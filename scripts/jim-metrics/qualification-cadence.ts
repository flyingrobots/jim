import { checkAccepted, checkInput, Key, matchingRefusal, proofTotal } from './qualification-command.ts';
import { epoch, Failure, frozenPolicy, Obstruction } from './qualification-contract.ts';
import type { CommandProof, Findings, Launch } from './qualification-contract.ts';
import { checkLaunch, checkPhases, checkSamples, LaunchMode } from './qualification-launch.ts';
import { recoveryMatches } from './qualification-mixed.ts';
import type { RecoveryFrame, RunRequirement } from './qualification-mixed.ts';
import { ranks } from './report.ts';
import { count, Phase, Status } from './timing.ts';

const cycle = Object.freeze([Key.Toggle, Key.Right, Key.Toggle, Key.Left]);
const overloadKeys = cycle.length;

export interface CadenceEvidence {
  paced: Launch;
  reopened: Launch;
  overload: Launch;
  overloadRealm: string;
  before: RecoveryFrame;
  after: RecoveryFrame;
  commands: readonly CommandProof[];
  overloadCommands: readonly CommandProof[];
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
  const dispatch: number[] = [], intended: number[] = [], scheduling: number[] = [], queue: number[] = [];
  for (const [index, command] of commands.entries()) {
    const row = paced.report.rows[index + 1];
    const located = findings.at(index + 1);
    if (!row) { located.require(false, Failure.Sample); continue; }
    checkInput(located, command, row, scheduled(index));
    checkAccepted(located, command, receipts);
    located.require(firstNs !== undefined && row.intendedNs === firstNs + index * frozenPolicy.cadenceIntervalNs, Failure.Cadence);
    const wake = evidence.wakeNs[index];
    if (wake !== undefined && count(wake) && wake >= row.intendedNs && row.dispatchNs !== null && wake <= row.dispatchNs) {
      scheduling.push(wake - row.intendedNs);
      queue.push(row.dispatchNs - wake);
    } else located.require(false, Failure.Cadence);
    if (row.status !== Status.Complete || row.frameNs === null || row.dispatchNs === null) continue;
    dispatch.push(row.frameNs - row.dispatchNs);
    intended.push(row.frameNs - row.intendedNs);
  }
  const p95 = ranks(intended)?.p95;
  findings.require(intended.length === frozenPolicy.cadenceKeys && p95 !== undefined && p95 <= frozenPolicy.keyP95Ns, Failure.KeyLatency);
  return { schedulingNs: ranks(scheduling), queueNs: ranks(queue), dispatchToFrameNs: ranks(dispatch), intendedToFrameNs: ranks(intended),
    totals: proofTotal(commands) };
}

function checkOverload(findings: Findings, evidence: CadenceEvidence, requirement: RunRequirement) {
  const { overload, overloadCommands } = evidence;
  checkLaunch(findings, overload, requirement.manifest, { ...requirement, opening: Phase.ColdImport, mode: LaunchMode.Overload });
  // The metrics listener ends the session after delivering the visible refusal.
  checkPhases(findings, overload.report, [Phase.ColdImport, ...phases(overloadKeys)]);
  findings.require(overloadCommands.length === overloadKeys && overload.report.rows[0]?.status === Status.Complete, Failure.Negative);
  const receipts = new Set<string>();
  let refused = 0;
  for (const [index, command] of overloadCommands.entries()) {
    const row = overload.report.rows[index + 1];
    const located = findings.at(index + 1);
    if (!row) { located.require(false, Failure.Sample); continue; }
    checkInput(located, command, row, scheduled(index));
    if (index === overloadKeys - 1) {
      const matches = matchingRefusal(row, command, Obstruction.Overflow);
      located.require(matches, Failure.Negative);
      if (matches) refused += 1;
    } else {
      located.require(row.status === Status.Complete, Failure.Negative);
      checkAccepted(located, command, receipts);
    }
  }
  return { refused, totals: proofTotal(overloadCommands) };
}

export function checkCadence(findings: Findings, evidence: CadenceEvidence, requirement: RunRequirement) {
  checkLaunch(findings.at('paced'), evidence.paced, requirement.manifest, { ...requirement, opening: Phase.ColdImport,
    mode: LaunchMode.Positive });
  checkLaunch(findings.at('reopen'), evidence.reopened, requirement.manifest, { ...requirement, opening: Phase.Reopen,
    mode: LaunchMode.Positive });
  checkPhases(findings, evidence.paced.report, [Phase.ColdImport, ...phases(frozenPolicy.cadenceKeys), Phase.Shutdown]);
  checkPhases(findings, evidence.reopened.report, [Phase.Reopen, Phase.Shutdown]);
  checkSamples(findings, evidence.paced.report);
  checkSamples(findings, evidence.reopened.report);
  findings.require(recoveryMatches(evidence.before, evidence.after, frozenPolicy.cadenceKeys, requirement), Failure.History);
  return { ...checkSlots(findings, evidence), overload: checkOverload(findings.at('overload'), evidence, requirement) };
}
