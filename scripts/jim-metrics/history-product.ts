import { realpathSync } from 'node:fs';
import { join } from 'node:path';
import { guardMacTrial } from '../jim-scale-guard/macos.ts';
import type { FrozenTrial } from '../jim-scale-guard/macos.ts';
import { Outcome, type Receipt } from '../jim-scale-guard/trial.ts';
import { DarwinWaitFiles } from './wait-files.ts';
import { DarwinSampler } from './darwin.ts';
import { monotonic, measureTerminal, productGuard } from './run.ts';
import { withMetricSchedule } from './schedule.ts';
import { Phase, Status } from './timing.ts';
import { EvidenceKind, frozenPolicy, hostLabel, toolchainLabel } from './qualification-contract.ts';
import type { Launch, TerminalReport } from './qualification-contract.ts';
import { HistoryDriver } from './history-driver.ts';
import { HistoryProof } from './history-proof.ts';
import { HistoryObservation } from './history-observation.ts';
import type { HistoryPlan } from './history-plan.ts';
import type { Segment, SegmentOutcome } from './history-control.ts';
import type { Verification } from './report.ts';
import { WalDirectory } from './wal-directory.ts';
import { LedgerError, requireLedger } from './wal-metadata.ts';
import { freezeBound, retainEvidence } from './history-evidence.ts';

const rssIntervalMs = 100;
// A denial before the guard's launch hook has no group to settle. Every
// subsequent recovery still has to acquire its own fresh admission.
export function canReadmit(guard: Receipt, enteredLaunch: boolean) {
  return guard.exit?.quiescent === true || (!enteredLaunch && guard.outcome === Outcome.Denied && guard.exit === null);
}
interface Attempt {
  extension: HistoryDriver['extension'];
  segment: Segment; launch: Launch; sourceVerification: Verification | null; failure: string | null;
  stored: boolean; wireWriter: number | null; verifiedEntries: number;
}

function describe(report: TerminalReport, driver: HistoryDriver) {
  if (driver.failure) return driver.failure;
  const incomplete = report.rows.find(row => row.status !== Status.Complete);
  if (report.guard.timedOut) return 'deadline';
  if (incomplete) return incomplete.phase + '/' + incomplete.status;
  if (report.guard.outcome !== Outcome.Completed) return 'guard/' + report.guard.outcome;
  const lifetimes = report.memory.lifetimes;
  if (!productGuard.inspect(report) || driver.writer === null || lifetimes.pids[1] !== driver.writer) return 'unverified-process-identity';
  if (report.errors.length || !driver.recovered) return 'incomplete-observation';
  return null;
}

export class ProductHistory {
  readonly attempts: Attempt[] = [];
  readonly proof: HistoryProof;
  private readonly config: HistoryPlan;
  private image: FrozenTrial['image'] = null;
  private readonly signal: AbortSignal;
  constructor(config: HistoryPlan, signal: AbortSignal) {
    this.config = config;
    this.signal = signal;
    this.proof = new HistoryProof(new WalDirectory(config.wal), config.manifest.echoPin, config.manifest.release);
  }
  private async prepare(segment: Segment, directory: string, time: ReturnType<typeof monotonic>) {
    const { plan, audit } = this.config;
    requireLedger(realpathSync(directory) === directory, 'noncanonical launch directory');
    const account = await DarwinWaitFiles.fresh(directory, audit);
    const instrumented = account.instrument(plan.argv);
    const observations = new HistoryObservation(directory, time.epochNs);
    const env = { ...instrumented.env, ...observations.environment() };
    const opening = segment.index === 0 ? Phase.ColdImport : Phase.Reopen;
    const toggles = Array.from({ length: segment.end - segment.start }, () => Phase.Toggle);
    const scheduled = withMetricSchedule({ ...plan, argv: instrumented.argv, env }, [opening, ...toggles, Phase.Shutdown]);
    const frozen = await freezeBound(scheduled, this.image);
    this.image = frozen.image;
    return { frozen, observations, sampler: new DarwinSampler(time.now, rssIntervalMs, account) };
  }
  private launch(report: TerminalReport, beginNs: string, endNs: string, writer: number | null): Launch {
    const { machineId, echoPin, release, cliSha256, hostSha256, runtimeDigest } = this.config.manifest;
    return { audit: { kind: EvidenceKind.Product, guardDigest: report.digest, echoPin, release },
      processId: writer === null ? '' : String(writer), beginNs, endNs, machineId, cliSha256, hostSha256, runtimeDigest, report };
  }
  private async measure(segment: Segment, boundary: { entered: boolean }) {
    const { manifest, evidenceDirectory } = this.config;
    const beginNs = String(process.hrtime.bigint());
    const time = monotonic();
    const directory = join(evidenceDirectory, 'launch-' + segment.index);
    const { frozen, observations, sampler } = await this.prepare(segment, directory, time);
    const cancel = new AbortController();
    const driver = new HistoryDriver(segment, observations, this.proof, () => cancel.abort());
    const signal = AbortSignal.any([cancel.signal, this.signal]);
    const fresh = segment.index === 0;
    const info = { revision: manifest.revision, hostClass: hostLabel, toolchain: toolchainLabel, runOrder: 1,
      seed: frozenPolicy.seed, workloadBytes: frozenPolicy.legacyBytes, freshProcess: true, emptyJimCache: fresh, osCache: manifest.reference.osCache };
    const verification = () => {
      try { return observations.verification(); } catch { return null; }
    };
    const report = await measureTerminal({ frozen, driver, info, signal }, {
      time, guard: (bound, observer) => guardMacTrial(bound, { ...observer, onLaunching: () => { boundary.entered = true; }, beforeLaunch: async checked => {
        await observer?.beforeLaunch?.(checked);
        if (fresh) requireLedger(new WalDirectory(this.config.wal).existingBytes() === null, 'preexisting image at launch');
      } }), sampler, verification: () => fresh ? null : verification(), sink() {},
    });
    let failure = describe(report, driver);
    const observed = verification();
    if (!failure) {
      try {
        observations.finish();
        const row = report.rows[0];
        requireLedger(observed !== null && observed.readBytes === frozenPolicy.legacyBytes && row?.dispatchNs != null && row.frameNs !== null
          && observed.beginNs >= row.dispatchNs && observed.endNs > observed.beginNs && observed.endNs <= row.frameNs, 'unverified source read');
      } catch { failure = 'incomplete-wire-or-source-observation'; }
    }
    const launch = this.launch(report, beginNs, String(process.hrtime.bigint()), driver.writer);
    const attempt = { segment, launch, sourceVerification: observed, failure, stored: false, wireWriter: driver.writer,
      verifiedEntries: driver.entries.length, extension: driver.extension };
    this.attempts.push(attempt);
    const item = driver.recovered && { launch, realm: this.config.realm, recovered: driver.recovered, entries: driver.entries };
    const safe = !this.signal.aborted && canReadmit(report.guard, boundary.entered);
    if (safe && report.guard.exit?.quiescent) {
      // This writer receives the evidence after the timed group is quiescent. It has
      // its own admission and uses the same verified fixed-size volume.
      try {
        await retainEvidence(this.config.plan, this.image, join(directory, 'receipt.json'),
          { segment, launch, sourceVerification: observed, failure, wireWriter: driver.writer,
            recovered: driver.recovered, extension: driver.extension, entries: driver.entries, commandCosts: this.proof.costs.slice(segment.start) });
        attempt.stored = true;
      } catch { attempt.failure ??= 'evidence-retention-denied'; }
    }
    if (attempt.failure) this.proof.stop();
    const retainedGenesis = fresh && !item && safe && !!report.guard.exit?.quiescent
      && new WalDirectory(this.config.wal).existingBytes() !== null;
    return { item, safe, failure: attempt.failure, retainedGenesis, extension: driver.extension };
  }
  async run(segment: Segment): Promise<SegmentOutcome> {
    process.stderr.write(JSON.stringify({ phase: segment.recovery ? 'prefix-recovery' : 'segment', start: segment.start, target: segment.end }) + '\n');
    const boundary = { entered: false };
    try { return await this.measure(segment, boundary); }
    catch (error) {
      this.proof.stop();
      return { item: null, safe: !boundary.entered && !this.signal.aborted,
        failure: error instanceof LedgerError ? error.message : 'launch-preparation-failed' };
    }
  }
}
