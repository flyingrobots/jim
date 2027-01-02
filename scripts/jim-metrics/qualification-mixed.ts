import { CursorAnchor, checkAccepted, checkInput, Key, proofTotal } from './qualification-command.ts';
import type { Anchor, ExpectedInput } from './qualification-command.ts';
import { Failure, frozenPolicy, hasText, sha256 } from './qualification-contract.ts';
import type { CommandProof, Findings, Launch, Manifest } from './qualification-contract.ts';
import { checkLaunch, checkP95, checkPhases, checkSamples, LaunchMode } from './qualification-launch.ts';
import { summarize } from './report.ts';
import { count, Phase } from './timing.ts';
import type { PhaseName } from './timing.ts';

const warmupPairs = 5;
const stepsPerAnchor = 25;
const timedPairs = 12;
const originalSeam = 8191;
const tailBuffer = 128;
const anchors = Object.freeze([CursorAnchor.Midpoint, CursorAnchor.Start, CursorAnchor.SecondBlockSeam, CursorAnchor.Tail]);
export const timedClasses = Object.freeze([Phase.Navigation, Phase.Toggle, Phase.Deletion]);

interface Position {
  anchor: Anchor;
  originalOffset: number;
  liveOffset: number;
}

export interface PositionProof extends Position {
  requested: number;
  effective: number;
  markerDigest: string;
  oracleMarkerDigest: string;
}

export interface MixedCommand {
  command: CommandProof;
  position: PositionProof | null;
}

export interface RecoveryFrame {
  realm: string;
  retained: number;
  head: string;
  cursor: number;
  registerDigest: string;
  editedDigest: string;
  oracleEditedDigest: string;
  receiptsDigest: string;
  sourceDigest: string;
}

export interface MixedEvidence {
  mixed: Launch;
  reopened: Launch;
  before: RecoveryFrame;
  after: RecoveryFrame;
  events: readonly MixedCommand[];
}

export interface RunRequirement {
  manifest: Manifest;
  bytes: number;
  order: number;
  sourceDigest: string;
}

interface Step extends ExpectedInput {
  phase: PhaseName;
  position: Position | null;
}

function repeated(length: number, phase: PhaseName, input: string): Step[] {
  return Array.from({ length }, () => ({ phase, input, entryFrames: 0, position: null }));
}

function pairs(length: number, phase: PhaseName): Step[] {
  return Array.from({ length }, () => [Key.Right, Key.Left]).flatMap(keys => keys.flatMap(key => repeated(1, phase, key)));
}

function originalOffset(anchor: Anchor, bytes: number) {
  switch (anchor) {
    case CursorAnchor.Midpoint: return bytes / 2;
    case CursorAnchor.Start: return 0;
    case CursorAnchor.SecondBlockSeam: return originalSeam;
    case CursorAnchor.Tail: return bytes - tailBuffer;
  }
}

function positionFor(anchor: Anchor, bytes: number) {
  const original = originalOffset(anchor, bytes);
  const precedingDeletes = anchor === CursorAnchor.SecondBlockSeam ? stepsPerAnchor
    : anchor === CursorAnchor.Tail ? stepsPerAnchor * 3 : 0;
  return { anchor, originalOffset: original, liveOffset: original - precedingDeletes };
}

function anchorBlock(anchor: Anchor, bytes: number): Step[] {
  const position = positionFor(anchor, bytes);
  const input = `:byte ${position.liveOffset}\r`;
  return [
    { phase: Phase.Positioning, position, input, entryFrames: input.length - 1 },
    ...repeated(stepsPerAnchor, Phase.Toggle, Key.Toggle),
    ...repeated(1, Phase.Navigation, Key.Right),
    ...repeated(stepsPerAnchor, Phase.Deletion, Key.Delete),
    ...pairs(timedPairs, Phase.Navigation),
  ];
}

function plannedMixed(bytes: number) {
  return [
    ...pairs(warmupPairs, Phase.Warmup),
    ...anchors.flatMap(anchor => anchorBlock(anchor, bytes)),
    ...[Key.Eof, Key.PageBack, Key.PageForward, Key.Left].flatMap(key => repeated(1, Phase.Final, key)),
  ];
}

function verifyPosition(findings: Findings, proof: PositionProof | null, expected: Position | null) {
  if (!expected) {
    findings.require(proof === null, Failure.Schedule);
    return;
  }
  findings.require(proof !== null && proof.anchor === expected.anchor && proof.originalOffset === expected.originalOffset
    && proof.liveOffset === expected.liveOffset && proof.requested === expected.liveOffset && proof.effective === expected.liveOffset
    && sha256(proof.oracleMarkerDigest) && proof.oracleMarkerDigest === proof.markerDigest, Failure.Schedule);
}

export function recoveryMatches(before: RecoveryFrame, after: RecoveryFrame, retained: number, requirement: RunRequirement) {
  return hasText(before.realm) && before.realm === after.realm && before.retained === retained && after.retained === retained
    && hasText(before.head) && before.head === after.head && count(before.cursor)
    && before.cursor <= requirement.bytes && before.cursor === after.cursor && sha256(before.registerDigest)
    && before.registerDigest === after.registerDigest && sha256(before.oracleEditedDigest)
    && before.editedDigest === before.oracleEditedDigest && after.editedDigest === before.oracleEditedDigest
    && after.oracleEditedDigest === before.oracleEditedDigest && sha256(before.receiptsDigest)
    && before.receiptsDigest === after.receiptsDigest && before.sourceDigest === requirement.sourceDigest
    && after.sourceDigest === requirement.sourceDigest;
}

export function checkMixed(findings: Findings, evidence: MixedEvidence, requirement: RunRequirement) {
  const { mixed, reopened, events } = evidence;
  const steps = plannedMixed(requirement.bytes);
  checkLaunch(findings.at('mixed'), mixed, requirement.manifest, { ...requirement, opening: Phase.ColdImport, mode: LaunchMode.Positive });
  checkLaunch(findings.at('reopen'), reopened, requirement.manifest, { ...requirement, opening: Phase.Reopen, mode: LaunchMode.Positive });
  checkPhases(findings, mixed.report, [Phase.ColdImport, ...steps.map(step => step.phase), Phase.Shutdown]);
  checkPhases(findings, reopened.report, [Phase.Reopen, Phase.Shutdown]);
  checkSamples(findings, mixed.report);
  checkSamples(findings, reopened.report);
  findings.require(events.length === frozenPolicy.acceptedHistory, Failure.Sample);
  findings.require(recoveryMatches(evidence.before, evidence.after, frozenPolicy.acceptedHistory, requirement), Failure.History);
  const receipts = new Set<string>();
  for (const [index, step] of steps.entries()) {
    const event = events[index], row = mixed.report.rows[index + 1];
    const located = findings.at(index + 1);
    if (event === undefined || row === undefined) { located.require(false, Failure.Sample); continue; }
    checkInput(located, event.command, row, step);
    checkAccepted(located, event.command, receipts);
    verifyPosition(located, event.position, step.position);
  }
  const classes = timedClasses.map(phase => checkP95(findings.at(phase), mixed.report.rows, phase));
  return { classes, seeks: summarize(mixed.report.rows, Phase.Positioning), warmups: summarize(mixed.report.rows, Phase.Warmup),
    finalMoves: summarize(mixed.report.rows, Phase.Final), totals: proofTotal(events.map(event => event.command)) };
}
