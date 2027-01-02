import assert from 'node:assert/strict';
import test from 'node:test';
import { judgeLegacyHistory } from '../scripts/jim-metrics/qualification-history.ts';
import { legacyHistory } from './fixtures/jim-policy-evidence.ts';
import { Qualification, Failure, VerdictStatus, frozenPolicy, EvidenceKind } from '../scripts/jim-metrics/qualification.ts';
import { Acquisition, Memory } from '../scripts/jim-metrics/memory.ts';
import { Phase, Status } from '../scripts/jim-metrics/timing.ts';
import { ms } from './fixtures/jim-policy-evidence.ts';
import { qualificationFixture, resetDurations } from './fixtures/jim-policy-trial.ts';

test('a complete legacy fixture passes only the legacy fixture gate', () => {
  const verdict = judgeLegacyHistory(legacyHistory());
  assert.equal(verdict.status, 'legacy-fixture-passed');
  assert.deepEqual(verdict.checkpoints.map(checkpoint => checkpoint.accepted), [10, 100, 300, 318]);
});



function verdict(evidence: ReturnType<typeof qualificationFixture>['evidence']) {
  return new Qualification({ read: () => evidence }).judge();
}

test('all alternating fixture trials retain exact phase counts and raw workload evidence', () => {
  const { evidence } = qualificationFixture();
  const result = verdict(evidence);
  assert.deepEqual(result.issues, []);
  assert.equal(result.status, VerdictStatus.FixturePassed);
  assert.deepEqual(result.results.map(trial => trial.runs.map(run => run.bytes / 1024 ** 2)), [[64, 1024], [1024, 64], [64, 1024]]);
  for (const trial of result.results) {
    for (const run of trial.runs) {
      // Protocol counts accepted commands, entry drafts and successful timed classes independently.
      assert.deepEqual(run.mixed.classes.map(sample => sample.complete), [100, 100, 100]);
      assert.deepEqual([run.mixed.seeks.complete, run.mixed.warmups.complete, run.mixed.finalMoves.complete], [4, 10, 4]);
      assert.equal(run.mixed.totals.ticks, 318);
      assert.ok(run.mixed.totals.inputKeys > 318);
      assert.equal(run.mixed.totals.invocations, 318);
      assert.equal(run.refusals.length, 1);
    }
  }
  assert.equal(result.raw.trials.length, 3);
});

test('missing positioning and a missing renderer fail despite a passing report summary', () => {
  const { evidence, scale } = qualificationFixture();
  const report = scale.mixed.mixed.report;
  assert.equal(report.valid, true);
  report.rows.splice(11, 1);
  const row = report.rows[12];
  assert.ok(row);
  row.status = Status.Missing;
  row.frameNs = null;
  const result = verdict(evidence);
  assert.ok(result.issues.some(issue => issue.code === Failure.Schedule && issue.path.includes('mixed')));
  assert.ok(result.issues.some(issue => issue.code === Failure.Sample && issue.path.includes('mixed')));
  assert.equal(result.status, VerdictStatus.Unqualified);
});

test('altered declared policy and elapsed guard deadline fail closed', () => {
  const { evidence, scale } = qualificationFixture();
  scale.mixed.mixed.report.guard.timedOut = true;
  const changed = { ...evidence, policy: { ...frozenPolicy, keyP95Ns: 101 * ms } };
  const result = verdict(changed);
  assert.ok(result.issues.some(issue => issue.code === Failure.Policy));
  assert.ok(result.issues.some(issue => issue.code === Failure.Guard && issue.path.includes('mixed')));
  assert.equal(result.status, VerdictStatus.Unqualified);
});

test('a slow timed class cannot hide within the mixed aggregate and keeps all nearest ranks', () => {
  const { evidence, scale } = qualificationFixture();
  let late = 0;
  resetDurations(scale.mixed.mixed, phase => phase === Phase.Toggle && late++ < 6 ? 101 * ms : ms);
  const result = verdict(evidence);
  assert.ok(result.issues.some(issue => issue.code === Failure.KeyLatency && issue.path.endsWith('.toggle')));
  const toggle = result.results[0]?.runs[1]?.mixed.classes.find(sample => sample.phase === Phase.Toggle);
  assert.deepEqual(toggle?.dispatchToFrameNs, { p50: ms, p90: ms, p95: 101 * ms, p99: 101 * ms, max: 101 * ms });
});

test('the exact latency ceilings pass and one nanosecond excess fails at each launch boundary', () => {
  const { evidence, scale } = qualificationFixture();
  resetDurations(scale.mixed.mixed, phase => phase === Phase.ColdImport ? 120_000 * ms : 100 * ms);
  resetDurations(scale.mixed.reopened, phase => phase === Phase.Reopen ? 30_000 * ms : ms);
  assert.equal(verdict(evidence).status, VerdictStatus.FixturePassed);
  resetDurations(scale.mixed.mixed, phase => phase === Phase.ColdImport ? 120_000 * ms + 1 : 100 * ms + 1);
  resetDurations(scale.mixed.reopened, phase => phase === Phase.Reopen ? 30_000 * ms + 1 : ms);
  const { issues } = verdict(evidence);
  for (const code of [Failure.Import, Failure.Reopen, Failure.KeyLatency]) assert.ok(issues.some(issue => issue.code === code));
});

test('a regression flags investigation only past a strict twenty-five percent increase', () => {
  const { evidence, scale, control } = qualificationFixture();
  resetDurations(control.mixed.mixed, () => 40 * ms);
  resetDurations(scale.mixed.mixed, () => 50 * ms);
  assert.deepEqual(verdict(evidence).results[0]?.regressions, []);
  resetDurations(scale.mixed.mixed, () => 50 * ms + 1);
  const result = verdict(evidence);
  assert.equal(result.status, VerdictStatus.FixturePassed);
  assert.equal(result.results[0]?.regressions.length, 3);
});

test('RSS uses reconstructed process lifetimes rather than a claimed coverage label', () => {
  const { evidence, scale } = qualificationFixture();
  const report = scale.mixed.mixed.report;
  const mib = 1024 ** 2;
  const model = new Memory(ms);
  model.sample({ beginNs: 0, endNs: 1, acquisition: Acquisition.Sweep,
    processes: [{ pid: 3, bytes: 256 * mib }, { pid: 4, bytes: 128 * mib }] });
  const highWater = [{ pid: 3, bytes: 256 * mib }, { pid: 4, bytes: 256 * mib }];
  report.memory = model.result({ complete: true, pids: [3, 4], highWater });
  assert.equal(verdict(evidence).status, VerdictStatus.FixturePassed);
  const child = highWater[1];
  assert.ok(child);
  child.bytes += 1;
  assert.ok(verdict(evidence).issues.some(issue => issue.code === Failure.MemoryUncertain));
  report.memory.lifetimes.complete = false;
  assert.ok(verdict(evidence).issues.some(issue => issue.code === Failure.MemoryIncomplete));
  const higher = new Memory(ms);
  higher.sample({ beginNs: 0, endNs: 1, acquisition: Acquisition.Simultaneous, processes: [{ pid: 3, bytes: 512 * mib + 1 }, { pid: 4, bytes: 1 }] });
  report.memory = higher.result({ complete: false, pids: [3, 4], highWater: [] });
  assert.ok(verdict(evidence).issues.some(issue => issue.code === Failure.MemoryExceeded));
});

test('one late history segment or a refusal prevents the tiny gate and leaves the raw attempt', () => {
  const evidence = legacyHistory();
  const fourth = evidence.launches[3]?.launch;
  assert.ok(fourth);
  resetDurations(fourth, phase => phase === Phase.Toggle ? 101 * ms : ms);
  assert.ok(judgeLegacyHistory(evidence).issues.some(issue => issue.code === Failure.KeyLatency));
  const first = fourth.report.rows[1];
  assert.ok(first);
  first.status = Status.Refused;
  const result = judgeLegacyHistory(evidence);
  assert.equal(result.status, VerdictStatus.Unqualified);
  assert.equal(result.firstRefusal?.row.ordinal, 2);
  assert.equal(result.firstRefusal?.processId, fourth.processId);
  assert.equal(result.firstRefusal?.acceptedBefore, 300);
  assert.equal(result.firstRefusal?.checkpoint.replayedRecords, 300);
});

test('cold verification must be witnessed through every cumulative checkpoint', () => {
  const evidence = legacyHistory();
  const final = evidence.launches.at(-1)?.launch.report;
  assert.ok(final);
  final.verification = null;
  const result = judgeLegacyHistory(evidence);
  assert.ok(result.issues.some(issue => issue.code === Failure.SourceIO && issue.path === 'history.4'));
  assert.equal(result.checkpoints.at(-1)?.verification, null);
});

test('reordered or truncated legacy history cannot qualify even if timings and memory are complete', () => {
  const evidence = legacyHistory();
  const result = judgeLegacyHistory({ ...evidence, launches: evidence.launches.filter((_, index) => index !== 3) });
  assert.ok(result.issues.some(issue => issue.code === Failure.History));
  assert.equal(result.status, VerdictStatus.Unqualified);
});

test('zero Tick coverage and a Tick on the expected refusal each fail independently', () => {
  const { evidence, scale } = qualificationFixture();
  const command = scale.mixed.events[13]?.command;
  const refused = scale.cadence.overloadCommands.at(-1);
  assert.ok(command && refused);
  command.ticks = 0;
  refused.ticks = 1;
  const { issues } = verdict(evidence);
  assert.ok(issues.some(issue => issue.code === Failure.Proof && issue.path.includes('mixed')));
  assert.ok(issues.some(issue => issue.code === Failure.Negative && issue.path.includes('overload')));
});

test('fixed cadence charges scheduling delay from the intended clock and requires drain', () => {
  const { evidence, scale } = qualificationFixture();
  const paced = scale.cadence.paced.report.rows;
  for (const row of paced.slice(1, 301)) {
    row.dispatchNs = row.intendedNs + 99 * ms;
    row.frameNs = row.decidedNs = row.intendedNs + 100 * ms;
  }
  scale.cadence.wakeNs = paced.slice(1, 301).map(row => row.intendedNs + 75 * ms);
  scale.cadence.queuedPeak = 1;
  const exact = verdict(evidence);
  assert.equal(exact.status, VerdictStatus.FixturePassed);
  assert.equal(exact.results[0]?.runs[1]?.cadence.schedulingNs?.p95, 75 * ms);
  assert.equal(exact.results[0]?.runs[1]?.cadence.queueNs?.p95, 24 * ms);
  const late = paced.slice(285, 301);
  for (const row of late) row.frameNs = row.decidedNs = row.intendedNs + 100 * ms + 1;
  scale.cadence.queuedFinal = 1;
  const { issues } = verdict(evidence);
  assert.ok(issues.some(issue => issue.code === Failure.KeyLatency && issue.path.endsWith('.cadence')));
  assert.ok(issues.some(issue => issue.code === Failure.Cadence));
});

test('a product label cannot upgrade a fixture without its launch audits', () => {
  const { evidence } = qualificationFixture();
  const result = verdict({ ...evidence, manifest: { ...evidence.manifest, kind: EvidenceKind.Product } });
  assert.ok(result.issues.some(issue => issue.code === Failure.Identity));
  assert.equal(result.status, VerdictStatus.Unqualified);
});

test('changed hardware, overlapping launches and exhausted raw guard usage cannot qualify', () => {
  const { evidence, control } = qualificationFixture();
  control.mixed.reopened.beginNs = control.mixed.mixed.beginNs;
  const finalUsage = control.mixed.mixed.report.usage.at(-1);
  assert.ok(finalUsage);
  finalUsage.data = 4 * 1024 ** 3 + 1;
  const configuration = { ...evidence.manifest, reference: { ...evidence.manifest.reference, power: 'battery' } };
  const result = verdict({ ...evidence, manifest: configuration });
  for (const code of [Failure.Reference, Failure.Serial, Failure.Guard]) assert.ok(result.issues.some(issue => issue.code === code));
  assert.equal(result.status, VerdictStatus.Unqualified);
});

test('a toggle must change its immediate text head even when the bytes later return', () => {
  const evidence = legacyHistory();
  const first = evidence.launches[0]?.entries[0];
  assert.ok(first?.state && first.predecessor);
  first.state.head = first.predecessor;
  const result = judgeLegacyHistory(evidence);
  assert.ok(result.issues.some(issue => issue.code === Failure.History && issue.path === 'history.0.1'));
});
