import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, realpath, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardMacTrial, privateControl, freezeTrial, freezeMacTrial } from '../scripts/jim-scale-guard/macos.ts';
import { sealRuntime } from '../scripts/jim-metrics/runtime-seal.ts';
import { withMetricSchedule } from '../scripts/jim-metrics/schedule.ts';
import { Phase, Status } from '../scripts/jim-metrics/timing.ts';
import { OracleFrame } from '../scripts/jim-metrics/frame.ts';
import { measureTerminal, monotonic } from '../scripts/jim-metrics/run.ts';
import { DarwinSampler, groupRss, maxRssFromDarwinTime, noLifetimes } from '../scripts/jim-metrics/darwin.ts';
import { Coverage } from '../scripts/jim-metrics/memory.ts';

const ms = 1_000_000;
const interval = 15;
const delayMs = 80;
const timeout = 8000;
const info = {
  revision: 'fixture-v1', hostClass: 'private-darwin-control', runOrder: 1, seed: 951, workloadBytes: 1,
  toolchain: process.version, freshProcess: true, emptyJimCache: true, osCache: 'default-unflushed',
};
test('Darwin counts RSS in KiB for each process in the guarded group and reads bytes from the exit record', () => {
  assert.deepEqual(groupRss(' 9  12 90\n 14 15  250\n 9 33 23', 9), [{ pid: 12, bytes: 92160 }, { pid: 33, bytes: 23552 }]);
  assert.throws(() => groupRss('9 12 missing', 9));
  assert.equal(maxRssFromDarwinTime('  998912  maximum resident set size\n 88 peak memory footprint'), 998912);
  assert.throws(() => maxRssFromDarwinTime('88 peak memory footprint'));
  assert.throws(() => maxRssFromDarwinTime('5 maximum resident set size\n9 maximum resident set size'));
});

test('a guarded raw PTY times the final delayed byte and its OS process census excludes the harness',
  { skip: process.platform !== 'darwin', timeout: timeout * 2 }, async () => {
    const cwd = await realpath(await mkdtemp(join(tmpdir(), 'jim-pty-metric-')));
    const time = monotonic();
    const plan = privateControl(cwd, [process.execPath, join(import.meta.dirname, 'fixtures/jim-metrics-child.ts'), String(delayMs)]);
    plan.terminal = 'pty';
    const frozen = freezeTrial(withMetricSchedule(plan, [Phase.ColdImport, Phase.Toggle]));
    let pid = 0;
    const sampler = new DarwinSampler(time.now, interval, { finish: async () => noLifetimes(), instrumentationPids: () => [] });
    const guard: typeof guardMacTrial = (f, observer) => guardMacTrial(f, { ...observer, onStarted: port => {
      pid = port.pid;
      observer?.onStarted?.(port);
    } });
    const ready = new OracleFrame(Buffer.from('READY'));
    let stored = '';
    try {
      const report = await measureTerminal({
        frozen, signal: AbortSignal.timeout(timeout), info, driver: { opening: { phase: Phase.ColdImport, frame: ready },
          onFrame: session => {
            if (session.timing.rows.length === 1) session.submit({
              phase: Phase.Toggle, input: Buffer.from('~'), frame: new OracleFrame(Buffer.from('frame:~!')),
            });
            else session.done();
          } },
      }, { guard, sampler, time, verification: () => null, sink: r => { stored = JSON.stringify(r); } });
      assert.equal(report.guard.outcome, 'completed', report.guard.reason);
      assert.equal(report.rows[1]?.status, Status.Complete);
      const key = report.phases.find(p => p.phase === Phase.Toggle);
      assert.ok((key?.dispatchToFrameNs?.max ?? 0) >= (delayMs - 2) * ms, JSON.stringify(key));
      assert.equal(report.memory.coverage, Coverage.Incomplete);
      assert.equal(report.memory.upperBytes, null);
      assert.ok(report.memory.series.some(s => s.processes.some(p => p.pid === pid)));
      assert.ok(report.memory.series.every(s => s.processes.every(p => p.pid !== process.pid)));
      assert.ok(report.observedScratchPeakBytes !== null && report.observedLogPeakBytes !== null);
      assert.equal(report.valid, false);
      assert.equal(stored.includes('frame:~!'), false);
    } finally { await rmdir(cwd); }
  });

const mounted = process.env['JIM_METRICS_CALIBRATION_ROOT'];
const controls = ['positive', 'extra-child', 'changed-before-launch', 'changed-at-exit'];
for (const mode of controls) test('guarded two-process lifetime evidence: ' + mode,
  { skip: !mounted || process.platform !== 'darwin', timeout: timeout * 2 }, async () => {
    if (!mounted) throw new RangeError('missing private image root');
    const extra = mode === 'extra-child';
    const { readFile, mkdtemp, copyFile, appendFile, writeFile } = await import('node:fs/promises');
    const { createHash } = await import('node:crypto');
    const { DarwinWaitFiles } = await import('../scripts/jim-metrics/wait-files.ts');
    const cwd = join(await realpath(mounted), 'mount');
    const directory = await mkdtemp(join(cwd, 'trial-'));
    const runtime = await mkdtemp(join(mounted, 'evidence/runtime-'));
    const cliPath = join(runtime, 'jim-metrics-cli.ts');
    const helper = join(runtime, 'jim-metrics-delay.ts');
    await copyFile(join(import.meta.dirname, 'fixtures/jim-metrics-cli.ts'), cliPath);
    await copyFile(join(import.meta.dirname, 'fixtures/jim-metrics-delay.ts'), helper);
    await writeFile(join(runtime, 'package.json'), '{"type":"module"}');

    const hostPath = '/bin/cat';
    const hash = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
    const runtimeRoots = [runtime, hostPath];
    const runtimeDigest = (await sealRuntime(runtimeRoots)).digest;
    const audit = { runtimeRoots, runtimeDigest, cliPath, hostPath, cliSha256: await hash(cliPath), hostSha256: await hash(hostPath) };
    const account = await DarwinWaitFiles.fresh(directory, audit);
    const instrument = account.instrument(extra ? [process.execPath, cliPath, 'extra-child'] : [process.execPath, cliPath]);
    const plan = privateControl(cwd, instrument.argv);
    Object.assign(plan, { env: instrument.env, terminal: 'pty', writableVolume: cwd, backingImage: join(mounted, 'control.dmg') });
    plan.inventory.evidence = [join(mounted, 'evidence')];
    plan.inventory.backing = [mounted];
    const time = monotonic();
    const sampler = new DarwinSampler(time.now, interval, account);
    if (mode === 'changed-before-launch') await appendFile(helper, '\n');
    const guard: typeof guardMacTrial = async (frozen, observer) => {
      const receipt = await guardMacTrial(frozen, observer);
      if (mode === 'changed-at-exit') await appendFile(helper, '\n');
      return receipt;
    };
    const result = await measureTerminal({
      frozen: await freezeMacTrial(withMetricSchedule(plan, [Phase.ColdImport, Phase.Toggle])), info, signal: AbortSignal.timeout(timeout),
      driver: { opening: { phase: Phase.ColdImport, frame: new OracleFrame(Buffer.from('READY')) }, onFrame: session => {
        if (session.timing.rows.length === 1) session.submit({ phase: Phase.Toggle, input: Buffer.from('~'), frame: new OracleFrame(Buffer.from('frame:~!')) });
        else session.done();
      } },
    }, { guard, time, sampler, verification: () => null, sink: () => {} });
    if (mode === 'changed-before-launch') {
      assert.equal(result.guard.outcome, 'denied');
      assert.match(result.guard.reason, /audited runtime differs/);
      assert.equal(result.guard.exit, null);
      assert.equal(result.rows.length, 0);
      assert.equal(result.valid, false);
      return;
    }
    if (mode === 'changed-at-exit') {
      assert.equal(result.guard.outcome, 'completed');
      assert.equal(result.memory.upperBytes, null);
      assert.equal(result.valid, false);
      return;
    }
    assert.equal(result.guard.outcome, 'completed', result.guard.reason + ' ' + JSON.stringify(result.errors));
    if (extra) {
      assert.equal(result.memory.lifetimes.pids.length, 3);
      assert.equal(result.memory.lifetimes.highWater.length, 1);
      assert.equal(result.memory.coverage, Coverage.Incomplete);
      assert.equal(result.memory.upperBytes, null);
      assert.equal(result.valid, false);
      return;
    }
    assert.equal(result.memory.lifetimes.highWater.length, 2, JSON.stringify(result.memory));
    assert.ok(result.memory.lifetimes.highWater.every(p => p.bytes > 0));
    assert.ok(result.memory.series.length);
    assert.deepEqual(result.memory.faults, []);
    const peaks = new Map(result.memory.lifetimes.highWater.map(row => [row.pid, row.bytes]));
    const discrepancies = result.memory.series.flatMap(sample => sample.processes.filter(row => {
      const exitBytes = peaks.get(row.pid);
      assert.ok(exitBytes, 'unaccounted PID ' + row.pid);
      return row.bytes > exitBytes;
    }));
    if (discrepancies.length) {
      assert.equal(result.memory.coverage, Coverage.Incomplete);
      assert.equal(result.memory.upperBytes, null);
      assert.equal(result.valid, false);
      console.log(JSON.stringify({ digest: result.digest, discrepancies, memory: result.memory }));
      return;
    }
    assert.equal(result.memory.coverage, Coverage.Within, JSON.stringify(result.memory));
    assert.equal(result.valid, true);
    console.log(JSON.stringify({ version: result.version, digest: result.digest, status: result.guard.outcome, valid: result.valid,
      rows: result.rows, seriesLength: result.memory.series.length, lowerBytes: result.memory.lowerBytes,
      upperBytes: result.memory.upperBytes, highWater: result.memory.lifetimes.highWater,
      observedScratchPeakBytes: result.observedScratchPeakBytes, observedLogPeakBytes: result.observedLogPeakBytes }));
  });
