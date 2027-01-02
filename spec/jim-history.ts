import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runHistory } from '../scripts/jim-metrics/history-control.ts';
import type { Segment } from '../scripts/jim-metrics/history-control.ts';
import { legacyHistory, launchFixture } from './fixtures/jim-policy-evidence.ts';
import { Failure } from '../scripts/jim-metrics/qualification-contract.ts';
import { Phase, Status } from '../scripts/jim-metrics/timing.ts';
import { refusal } from '../scripts/jim-scale-guard/trial.ts';
import * as product from '../scripts/jim-metrics/history-product.ts';

function fixture(fault: 'refuse' | 'reset' | 'late') {
  const evidence = legacyHistory();
  const calls: Segment[] = [];
  const run = async (segment: Segment) => {
    calls.push(segment);
    const item = evidence.launches[segment.index];
    assert.ok(item);
    if (segment.recovery) {
      const prior = evidence.launches[1];
      assert.ok(prior);
      const last = prior.entries.at(-1);
      assert.ok(last?.state && last.accounting);
      const ids = evidence.launches.slice(0, 2).flatMap(s => s.entries.map(e => String(e.recordId)));
      const n = ids.length;
      const recovered = { state: last.state, accounting: last.accounting, recordIds: ids,
        replayedRecords: n, derivedGenesisExecutions: n * (n + 1) / 2 };
      const launch = launchFixture({ index: segment.index, phases: [Phase.Reopen, Phase.Shutdown] });
      return { item: { ...item, recovered, launch, entries: [] }, safe: true, failure: null };
    }
    if (fault === 'reset' && segment.index === 1) return { item: null, safe: false, failure: 'cold-prefix-mismatch' };
    if (fault === 'refuse' && segment.index === 1) {
      const row = item.launch.report.rows.at(-2);
      assert.ok(row);
      row.status = Status.Refused;
      item.launch.report.rows.pop();
      item.entries = item.entries.slice(0, -1);
      return { item, safe: true, failure: 'refused' };
    }
    if (fault === 'late' && segment.index === 3) {
      const rows = item.launch.report.rows;
      for (const [i, row] of rows.entries()) {
        const start = i * 200_000_000;
        Object.assign(row, { dispatchNs: start, intendedNs: start, decidedNs: start + 101_000_000, frameNs: start + 101_000_000 });
      }
    }
    return { item, safe: true, failure: null };
  };
  return { run, calls, evidence };
}

test('the refused hundredth physical key ends editing and reopens the exact 99-command prefix', async () => {
  const f = fixture('refuse');
  const result = await runHistory(f.evidence.manifest, f.evidence.realm, f.run);
  assert.deepEqual(f.calls.map(s => [s.start, s.end, s.recovery]), [[0, 10, false], [10, 100, false], [99, 99, true]]);
  assert.equal(result.verdict.firstRefusal?.acceptedBefore, 99);
  assert.equal(result.verdict.failureRecovery.status, 'proven');
});

test('a lost reply reports a durable extension without crediting the unacknowledged command', async () => {
  const f = fixture('refuse');
  const hundred = f.evidence.launches[2];
  assert.ok(hundred);
  const extension = { acknowledged: 99, observed: 100, recordId: 'extra', attempt: 'attempt', receipt: 'receipt', invocationBytes: 1285 };
  const result = await runHistory(f.evidence.manifest, f.evidence.realm, async s => s.recovery
    ? { item: { ...hundred, entries: [] }, safe: true, failure: null, extension } : f.run(s));
  assert.equal(result.verdict.accepted, 99);
  assert.equal(result.verdict.status, 'unqualified');
  assert.equal(result.verdict.failureRecovery.status, 'unqualified');
  assert.equal(result.verdict.failureRecovery.prefix, null);
  assert.deepEqual(result.durableExtension, extension);
});

test('a settled first launch with a retained genesis gets a readmitted zero-key opening', async () => {
  for (const retainedGenesis of [true, false]) {
    const f = legacyHistory(), calls: Segment[] = [];
    const result = await runHistory(f.manifest, f.realm, async segment => {
      calls.push(segment);
      return { item: null, safe: true, failure: 'opening-failed', retainedGenesis };
    });
    assert.equal(calls.length, retainedGenesis ? 2 : 1);
    if (retainedGenesis) assert.deepEqual(calls[1], { index: 1, start: 0, end: 0, recovery: true });
    assert.equal(result.verdict.status, 'unqualified');
  }
});

test('a late final ten leaves every key and every checkpoint available to the frozen verdict', async () => {
  const f = fixture('late');
  const result = await runHistory(f.evidence.manifest, f.evidence.realm, f.run);
  assert.equal(result.verdict.accepted, 318);
  assert.ok(result.verdict.issues.some(issue => issue.code === Failure.KeyLatency));
  assert.equal(result.verdict.checkpoints.at(-1)?.lastTenNs?.p95, 101_000_000);
});

test('a cold reset with uncertain custody cannot dispatch a subsequent key or launch', async () => {
  const f = fixture('reset');
  const result = await runHistory(f.evidence.manifest, f.evidence.realm, f.run);
  assert.deepEqual(f.calls.map(s => s.start), [0, 10]);
  assert.equal(result.failure, 'cold-prefix-mismatch');
  assert.equal(result.verdict.failureRecovery.status, 'missing');
});

test('a denial before starting a process allows only a fresh guarded recovery', async () => {
  const denied = refusal('exclusive custody unavailable');
  assert.equal(product.canReadmit(denied, false), true);
  assert.equal(product.canReadmit(denied, true), false);
  assert.equal(product.canReadmit(refusal('unknown launch error'), true), false);
  const f = legacyHistory(), launches: Segment[] = [];
  const result = await runHistory(f.manifest, f.realm, async segment => {
    launches.push(segment);
    if (segment.index === 1) return { item: null, safe: true, failure: 'guard/denied' };
    if (segment.index === 0) return { item: f.launches[0] ?? null, safe: true, failure: null };
    const cold = f.launches[1];
    assert.ok(cold);
    return { item: { ...cold, entries: [], launch: launchFixture({ index: 2, phases: [Phase.Reopen, Phase.Shutdown] }) },
      safe: true, failure: null };
  });
  assert.deepEqual(launches.at(-1), { index: 2, start: 10, end: 10, recovery: true });
  assert.equal(result.failedSegment?.start, 10);
  assert.equal(result.verdict.failureRecovery.status, 'proven');
});

test('failure after the final frame can independently prove its prefix without passing', async () => {
  const f = legacyHistory();
  const result = await runHistory(f.manifest, f.realm, async segment => {
    const final = f.launches[4];
    assert.ok(final);
    if (segment.recovery) return {
      item: { ...final, launch: launchFixture({ index: 5, phases: [Phase.Reopen, Phase.Shutdown] }) }, safe: true, failure: null,
    };
    return { item: f.launches[segment.index] ?? null, safe: true, failure: segment.index === 4 ? 'evidence-retention-denied' : null };
  });
  assert.equal(result.verdict.failureRecovery.status, 'proven');
  assert.equal(result.verdict.failureRecovery.prefix?.accepted, 318);
  assert.equal(result.verdict.status, 'unqualified');
});

test('a complete cold frame over the target still preserves later diagnostic observations', async () => {
  const f = legacyHistory();
  const late = f.launches[2];
  assert.ok(late);
  const delay = 31_000_000_000;
  for (const row of late.launch.report.rows) {
    if (row.ordinal > 1) { row.intendedNs += delay; row.dispatchNs = row.intendedNs; }
    row.frameNs = row.decidedNs = delay + row.ordinal * 1_000_000;
  }
  const result = await runHistory(f.manifest, f.realm, async segment => ({
    item: f.launches[segment.index] ?? null, safe: true, failure: null,
  }));
  assert.equal(result.verdict.accepted, 318);
  assert.equal(result.verdict.status, 'unqualified');
  assert.deepEqual(result.verdict.issues.map(issue => issue.code), [Failure.Reopen]);
});
