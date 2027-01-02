import { checkCadence } from './qualification-cadence.ts';
import type { CadenceEvidence } from './qualification-cadence.ts';
import { EvidenceKind, Failure, Findings, frozenPolicy, hasText, sha256, VerdictStatus } from './qualification-contract.ts';
import type { Launch, Manifest, PolicyDeclaration, ProductGuardPort } from './qualification-contract.ts';
import { checkHistory, historyLaunches, judgeLegacyHistory } from './qualification-history.ts';
import { HistoryMode } from './qualification-history-types.ts';
import type { HistoryEvidence } from './qualification-history-types.ts';
import { checkDeclaration, checkSerial } from './qualification-launch.ts';
import { checkMixed, timedClasses } from './qualification-mixed.ts';
import type { MixedEvidence } from './qualification-mixed.ts';
import { count, Status } from './timing.ts';

export { EvidenceKind, Failure, frozenPolicy, referenceHost, VerdictStatus } from './qualification-contract.ts';
export { judgeLegacyHistory };
export type { LegacyHistoryEvidence } from './qualification-history-types.ts';

export interface CorpusEvidence {
  bytes: number;
  allocatedBytes: number;
  regularFile: boolean;
  seed: number;
  blockBytes: number;
  distinctBlocks: number;
  generatorVersion: string;
  digest: string;
  observedDigest: string;
  afterDigest: string;
  toggledDigest: string;
}

export interface SizeRun {
  corpus: CorpusEvidence;
  mixed: MixedEvidence;
  toggleHistory: HistoryEvidence;
  motionHistory: HistoryEvidence;
  cadence: CadenceEvidence;
}

export interface TrialPair {
  trial: number;
  runs: readonly SizeRun[];
}

export interface QualificationEvidence {
  policy: PolicyDeclaration;
  manifest: Manifest;
  trials: readonly TrialPair[];
}

export interface QualificationSource { read(): QualificationEvidence; productGuard?: ProductGuardPort }

function checkCorpus(findings: Findings, corpus: CorpusEvidence) {
  const blocks = corpus.bytes / corpus.blockBytes;
  findings.require(corpus.regularFile && count(corpus.bytes) && count(corpus.allocatedBytes) && corpus.allocatedBytes >= corpus.bytes
    && count(blocks) && blocks > 1 && count(corpus.blockBytes) && count(corpus.distinctBlocks)
    && corpus.distinctBlocks > blocks / 2 && corpus.distinctBlocks <= blocks && corpus.seed === frozenPolicy.seed
    && hasText(corpus.generatorVersion), Failure.Corpus);
  findings.require(sha256(corpus.digest) && corpus.observedDigest === corpus.digest && corpus.afterDigest === corpus.digest
    && sha256(corpus.toggledDigest) && corpus.toggledDigest !== corpus.digest, Failure.Corpus);
}

function launchesOf(run: SizeRun): Launch[] {
  return [
    run.mixed.mixed, run.mixed.reopened,
    ...historyLaunches(run.toggleHistory),
    ...historyLaunches(run.motionHistory),
    run.cadence.paced, run.cadence.reopened, run.cadence.overload,
  ];
}

function realmsOf(run: SizeRun) {
  return [run.mixed.before.realm, run.toggleHistory.realm, run.motionHistory.realm, run.cadence.before.realm, run.cadence.overloadRealm];
}

function summarizeRun(findings: Findings, run: SizeRun, manifest: Manifest, order: number, productGuard?: ProductGuardPort) {
  const { corpus } = run;
  checkCorpus(findings.at('corpus'), corpus);
  const requirement = { manifest, order, bytes: corpus.bytes, sourceDigest: corpus.digest };
  const mixed = checkMixed(findings.at('mixed'), run.mixed, requirement);
  const toggleHistory = checkHistory(findings.at('toggle-history'), { history: run.toggleHistory, manifest, productGuard,
    requirement: { ...requirement, mode: HistoryMode.Toggle, toggledDigest: corpus.toggledDigest } });
  const motionHistory = checkHistory(findings.at('motion-history'), { history: run.motionHistory, manifest, productGuard,
    requirement: { ...requirement, mode: HistoryMode.Motion, toggledDigest: null } });
  const cadence = checkCadence(findings.at('cadence'), run.cadence, requirement);
  const refusals = launchesOf(run).flatMap(launch => launch.report.rows
    .filter(row => row.status === Status.Refused)
    .map(row => ({ processId: launch.processId, row })));
  return { bytes: corpus.bytes, mixed, toggleHistory, motionHistory, cadence, refusals };
}

type RunResult = ReturnType<typeof summarizeRun>;

function regressions(runs: readonly RunResult[]) {
  const control = runs.find(run => run.bytes === frozenPolicy.controlBytes);
  const scale = runs.find(run => run.bytes === frozenPolicy.scaleBytes);
  return timedClasses.flatMap(phase => {
    const baseline = control?.mixed.classes.find(sample => sample.phase === phase)?.dispatchToFrameNs?.p95;
    const measured = scale?.mixed.classes.find(sample => sample.phase === phase)?.dispatchToFrameNs?.p95;
    const fullPercent = 100;
    if (baseline === undefined || measured === undefined
      || measured * fullPercent <= baseline * (fullPercent + frozenPolicy.regressionPercent)) return [];
    return [{ phase, controlP95Ns: baseline, scaleP95Ns: measured, percent: baseline ? fullPercent * (measured / baseline - 1) : null }];
  });
}

function complete<T>(items: readonly T[], count: number) {
  return items.length === count && Array.from({ length: count }, (_, index) =>
    Object.hasOwn(items, index) && items[index] !== undefined && items[index] !== null).every(Boolean);
}

function checkPair(findings: Findings, manifest: Manifest, pair: TrialPair, index: number, productGuard?: ProductGuardPort) {
  const scaleFirst = index % 2 === 1;
  const sizes = scaleFirst ? [frozenPolicy.scaleBytes, frozenPolicy.controlBytes] : [frozenPolicy.controlBytes, frozenPolicy.scaleBytes];
  findings.require(pair.trial === index + 1 && complete(pair.runs, sizes.length)
    && pair.runs.every((run, order) => run.corpus.bytes === sizes[order]), Failure.Trial);
  const runs = pair.runs.flatMap((run, order) => run == null ? [] : [summarizeRun(findings.at(order + 1), run, manifest, index * sizes.length + order + 1, productGuard)]);
  return { trial: pair.trial, runs, regressions: regressions(runs) };
}

export class Qualification {
  private readonly source: QualificationSource;
  constructor(source: QualificationSource) {
    this.source = source;
  }

  judge() {
    const evidence = this.source.read();
    const findings = new Findings();
    const { manifest, policy, trials } = evidence;
    checkDeclaration(findings, policy, manifest);
    findings.require(complete(trials, frozenPolicy.trialCount), Failure.Trial);
    const runs = trials.flatMap(trial => trial?.runs.filter(run => run != null) ?? []);
    const realms = runs.flatMap(realmsOf);
    const generators = new Set(runs.map(run => run.corpus.generatorVersion));
    findings.require(realms.every(hasText) && new Set(realms).size === realms.length, Failure.History);
    findings.require(generators.size === 1, Failure.Corpus);
    checkSerial(findings.at('launches'), manifest, runs.flatMap(launchesOf), this.source.productGuard);
    const results = trials.flatMap((trial, index) => trial == null ? [] : [checkPair(findings.at('trials').at(index + 1), manifest, trial, index, this.source.productGuard)]);
    const pass = manifest.kind === EvidenceKind.Product ? VerdictStatus.Qualified : VerdictStatus.FixturePassed;
    return { version: frozenPolicy.version, status: findings.issues.length ? VerdictStatus.Unqualified : pass,
      results, issues: findings.issues, raw: evidence };
  }
}
