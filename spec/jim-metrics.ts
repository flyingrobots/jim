import assert from 'node:assert/strict';
import test from 'node:test';
import { Phase, Timing, Status } from '../scripts/jim-metrics/timing.ts';
import { Memory, Acquisition, Coverage } from '../scripts/jim-metrics/memory.ts';
import { OracleFrame } from '../scripts/jim-metrics/frame.ts';
import { summarize } from '../scripts/jim-metrics/report.ts';

test('each phase retains its 100 samples and exact nearest ranks including a late tail', () => {
  let ns = 0;
  const timing = new Timing(() => ns);
  for (const phase of Object.values(Phase)) {
    for (let i = 1; i <= 100; i++) {
      timing.start(phase, ns);
      ns += i;
      timing.finish(Status.Complete);
    }
  }
  for (const phase of Object.values(Phase)) {
    const result = summarize(timing.rows, phase);
    assert.deepEqual(result.dispatchToFrameNs, { p50: 50, p90: 90, p95: 95, p99: 99, max: 100 });
    assert.equal(result.complete, 100);
    assert.equal(result.total, 100);
  }
});

test('queue delay, late observation, missed slot, refusal and missing frame remain visible', () => {
  let ns = 3;
  const timing = new Timing(() => ns);
  timing.start(Phase.Toggle, 0);
  ns = 5;
  timing.miss(Phase.Toggle, 4);
  ns = 13;
  timing.finish(Status.Complete);
  timing.start(Phase.Toggle, 13);
  timing.finish(Status.Refused);
  timing.start(Phase.Toggle, 13);
  ns = 100;
  timing.finish(Status.Timeout);
  const result = summarize(timing.rows, Phase.Toggle);
  assert.deepEqual(timing.rows.map(r => r.status), [Status.Complete, Status.Missed, Status.Refused, Status.Timeout]);
  assert.equal(result.dispatchToFrameNs?.max, 10);
  assert.equal(result.intendedToFrameNs?.max, 13);
  assert.equal(result.queueNs?.max, 3);
  assert.deepEqual([result.complete, result.total], [1, 4]);
  assert.equal(timing.rows[3]?.frameNs, null);
});

test('the frame oracle requires the full byte sequence and rejects stale or surplus output', () => {
  const frame = new OracleFrame(Buffer.from('abc\r\n'), Buffer.from('refused\r\n'));
  assert.equal(frame.feed(Buffer.from('ab')), null);
  assert.equal(frame.feed(Buffer.from('c\r')), null);
  assert.equal(frame.feed(Buffer.from('\n')), Status.Complete);
  assert.equal(new OracleFrame(Buffer.from('frame')).feed(Buffer.from('frame+')), Status.Unmatched);
  assert.equal(new OracleFrame(Buffer.from('frame')).feed(Buffer.from('race')), Status.Unmatched);
  assert.equal(new OracleFrame(Buffer.from('ok'), Buffer.from('no')).feed(Buffer.from('no')), Status.Refused);
});

const MiB = 1024 ** 2;
const memoryLimit = 512 * MiB;
const row = (pid: number, mib: number) => ({ pid, bytes: mib * MiB });
test('staggered RSS peaks straddle the budget and a proven exceedance fails despite a missing descendant', () => {
  const memory = new Memory(20);
  memory.sample({ beginNs: 0, endNs: 1, acquisition: Acquisition.Simultaneous, processes: [row(7, 300), row(8, 10)] });
  memory.sample({ beginNs: 20, endNs: 21, acquisition: Acquisition.Simultaneous, processes: [row(7, 10), row(8, 300)] });
  const lifetime = { complete: true, pids: [7, 8], highWater: [row(7, 300), row(8, 300)] };
  const result = memory.result(lifetime);
  assert.equal(result.lowerBytes, 310 * MiB);
  assert.equal(result.upperBytes, 600 * MiB);
  assert.equal(result.coverage, Coverage.Straddles);
  assert.equal(memory.result({ ...lifetime, pids: [7, 8, 9] }).upperBytes, null);
  assert.equal(memory.result({ ...lifetime, complete: false }).coverage, Coverage.Incomplete);
  memory.sample({ beginNs: 40, endNs: 41, acquisition: Acquisition.Simultaneous, processes: [row(7, 400), row(8, 150)] });
  assert.equal(memory.result({ complete: false, pids: [], highWater: [] }).coverage, Coverage.Exceeded);
});

test('a non-atomic sweep has only a single-process lower bound and requires consistent lifetime coverage', () => {
  const memory = new Memory(100);
  memory.sample({ beginNs: 1, endNs: 6, acquisition: Acquisition.Sweep, processes: [row(2, 250), row(3, 250)] });
  const lifetime = { complete: true, pids: [2, 3], highWater: [row(2, 256), row(3, 256)] };
  const result = memory.result(lifetime);
  assert.equal(result.upperBytes, memoryLimit);
  assert.equal(result.coverage, Coverage.Within);
  assert.equal(result.lowerBytes, 256 * MiB);
  assert.equal(result.maxSweepBytes, 500 * MiB);
  assert.equal(result.maxSimultaneousBytes, null);
  for (const highWater of [[row(2, 200), row(3, 256)], [row(2, 256)], [row(2, 256), row(2, 256)]]) {
    assert.equal(memory.result({ ...lifetime, highWater }).coverage, Coverage.Incomplete);
  }
});

test('calibration rejects the late final byte and the unfinished render separately', async () => {
  const { calibrate } = await import('../scripts/jim-metrics/report.ts');
  const { TerminalSession } = await import('../scripts/jim-metrics/session.ts');
  const cases: [number, string, boolean][] = [[10, '!', true], [11, '!', false], [5, '', false]];
  for (const [delay, suffix, accepted] of cases) {
    let ns = 0;
    const session = new TerminalSession(() => ns, {
      opening: { phase: Phase.ColdImport, frame: new OracleFrame(Buffer.from('ok!')) },
      onFrame: s => s.done(),
    }, () => assert.fail('unexpected cancellation'));
    session.release();
    session.bytes(Buffer.from('ok'));
    ns = delay;
    if (suffix) session.bytes(Buffer.from(suffix));
    session.finish(Status.Missing);
    assert.equal(calibrate(session.timing.rows, [{ phase: Phase.ColdImport, expected: 1, maxIntendedNs: 10 }]), accepted);
    assert.equal(session.timing.rows[0]?.status, suffix ? Status.Complete : Status.Missing);
  }
});

test('reopen wall time includes verified source I/O and requires its own fresh process', async () => {
  const { measureReport } = await import('../scripts/jim-metrics/report.ts');
  const { Outcome, refusal } = await import('../scripts/jim-scale-guard/trial.ts');
  const stamp = {
    revision: 'abc', hostClass: 'm', runOrder: 1, seed: 951, workloadBytes: 5, toolchain: 'fake',
    freshProcess: true, emptyJimCache: false, osCache: 'unflushed',
  };
  const usage = { measuredMs: 0, build: 0, data: 10, logs: 2, free: 1e11, pendingData: 0,
    pendingLogs: 0, pendingBacking: 0, backing: [{ path: '/', bytes: 1e11 }], quotaFree: null, pressure: false };
  const memory = new Memory(20);
  memory.sample({ beginNs: 1, endNs: 1, acquisition: Acquisition.Simultaneous, processes: [row(2, 30)] });
  let ns = 3;
  const timing = new Timing(() => ns);
  timing.start(Phase.Reopen, ns);
  ns = 71;
  timing.finish(Status.Complete);
  const proof = {
    guard: { ...refusal(''), outcome: Outcome.Completed, initial: usage, final: usage, exit: { quiescent: true, code: 0, signal: null } },
    expectedPhases: [Phase.Reopen], digest: 'fixture', usage: [usage, { ...usage, data: 104, logs: 4 }, usage], rows: timing.rows, epochNs: '100000',
    verification: { beginNs: 10, endNs: 50, readBytes: 5 }, errors: [], backpressure: [],
    memory: memory.result({ complete: true, pids: [2], highWater: [row(2, 32)] }),
  };
  const report = measureReport(stamp, proof);
  assert.equal(report.valid, true);
  for (const expectedPhases of [[], [Phase.Reopen, Phase.Toggle], [Phase.ColdImport]]) {
    assert.equal(measureReport(stamp, { ...proof, expectedPhases }).valid, false, JSON.stringify(expectedPhases));
  }
  assert.equal(report.phases.find(p => p.phase === Phase.Reopen)?.dispatchToFrameNs?.max, 68);
  assert.deepEqual(report.verification, { beginNs: 10, endNs: 50, readBytes: 5 });
  assert.deepEqual([report.observedScratchPeakBytes, report.observedLogPeakBytes], [100, 4]);
  for (const verification of [null, { beginNs: 1, endNs: 30, readBytes: 5 }, { beginNs: 4, endNs: 80, readBytes: 5 },
    { beginNs: 50, endNs: 10, readBytes: 5 }, { beginNs: 10, endNs: 50, readBytes: 0 }]) {
    assert.equal(measureReport(stamp, { ...proof, verification }).valid, false);
  }
  assert.equal(measureReport({ ...stamp, freshProcess: false }, proof).valid, false);
});

test('a buffered final byte after guard deadline cannot complete a pending frame', async () => {
  const { TerminalSession } = await import('../scripts/jim-metrics/session.ts');
  const session = new TerminalSession(() => 10, {
    opening: { phase: Phase.ColdImport, frame: new OracleFrame(Buffer.from('AB')) },
    onFrame: () => assert.fail('late frame was accepted'),
  }, () => {});
  session.release();
  session.bytes(Buffer.from('A'));
  session.timeout();
  session.bytes(Buffer.from('B'));
  session.finish(Status.Missing);
  assert.equal(session.timing.rows[0]?.status, Status.Timeout);
  assert.equal(summarize(session.timing.rows, Phase.ColdImport).complete, 0);
});

test('the runtime seal rejects replaced files, changed transitive imports and symbolic links', async () => {
  const { sealRuntime } = await import('../scripts/jim-metrics/runtime-seal.ts');
  const { mkdtemp, writeFile, realpath, rename, symlink, rm } = await import('node:fs/promises');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'jim-runtime-seal-')));
  const module = join(root, 'helper.mjs');
  try {
    await writeFile(module, 'export default 1;');
    const first = await sealRuntime([root]);
    await writeFile(module, 'export default 2;');
    assert.notEqual((await sealRuntime([root])).digest, first.digest);
    await writeFile(join(root, 'new'), 'export default 1;');
    await rename(join(root, 'new'), module);
    const replacement = await sealRuntime([root]);
    assert.equal(first.digest, replacement.digest);
    assert.notEqual(first.identity, replacement.identity);
    await symlink(module, join(root, 'alias'));
    await assert.rejects(sealRuntime([root]), /symlink|unsupported/);
  } finally { await rm(root, { recursive: true }); }
});

test('the measurement entry distinguishes an internal deadline from an early clean EOF', async () => {
  const { measureTerminal } = await import('../scripts/jim-metrics/run.ts');
  const { freezeTrial, privateControl } = await import('../scripts/jim-scale-guard/macos.ts');
  const { withMetricSchedule } = await import('../scripts/jim-metrics/schedule.ts');
  const { refusal } = await import('../scripts/jim-scale-guard/trial.ts');
  const plan = privateControl('/control', ['/bin/true']);
  plan.terminal = 'pty';
  const frozen = freezeTrial(withMetricSchedule(plan, [Phase.ColdImport, Phase.Toggle]));
  for (const timedOut of [false, true]) {
    const result = await measureTerminal({
      frozen, signal: new AbortController().signal,
      info: { revision: 'test', toolchain: 'fake', seed: 1, runOrder: 1, workloadBytes: 1, hostClass: 'fixture',
        freshProcess: true, emptyJimCache: true, osCache: 'fixture' },
      driver: { opening: { phase: Phase.ColdImport, frame: new OracleFrame(Buffer.from('ok')) }, onFrame: () => assert.fail() },
    }, {
      guard: async (trial, observer) => {
        observer?.onRelease?.();
        observer?.onBytes?.(Buffer.from('o'));
        return { ...refusal('control ended'), digest: trial.digest, manifest: null, timedOut };
      },
      time: { now: () => 1, epochNs: '0' },
      sampler: { start: () => {}, finish: async () => new Memory(10).result({ complete: false, pids: [], highWater: [] }) },
      verification: () => null, sink: () => {},
    });
    assert.deepEqual(result.expectedPhases, [Phase.ColdImport, Phase.Toggle]);
    assert.equal(result.rows[0]?.status, timedOut ? Status.Timeout : Status.Missing);
    assert.equal(result.valid, false);
  }
});

test('a Darwin RSS reading above the same waited PID high-water invalidates the upper bound', () => {
  const cli = { pid: 55084, bytes: 65290240 };
  const host = { pid: 55299, bytes: 1589248 };
  const lifetimes = { complete: true, pids: [cli.pid, host.pid], highWater: [cli, host] };
  for (const hostBytes of [host.bytes, 1654784]) {
    const memory = new Memory(15000000);
    memory.sample({ beginNs: 348277917, endNs: 378769375, acquisition: Acquisition.Sweep,
      processes: [{ pid: cli.pid, bytes: 63946752 }, { pid: host.pid, bytes: hostBytes }] });
    const result = memory.result(lifetimes);
    assert.equal(result.upperBytes, hostBytes === host.bytes ? 66879488 : null);
    assert.equal(result.coverage, hostBytes === host.bytes ? Coverage.Within : Coverage.Incomplete);
  }
});
