import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, realpath, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { guardMacTrial, privateControl, freezeTrial, freezeMacTrial } from '../scripts/jim-scale-guard/macos.ts';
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
    const frozen = freezeTrial(plan);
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
for (const extra of [false, true]) test(extra ? 'an additional short-lived child invalidates the lifetime ledger'
  : 'a guarded two-process control accounts for the short-lived native host through exit',
  { skip: !mounted || process.platform !== 'darwin', timeout: timeout * 2 }, async () => {
    if (!mounted) throw new RangeError('missing private image root');
    const { readFile, mkdir } = await import('node:fs/promises');
    const { createHash } = await import('node:crypto');
    const { DarwinWaitFiles } = await import('../scripts/jim-metrics/wait-files.ts');
    const cwd = join(await realpath(mounted), 'mount');
    const directory = join(cwd, 'trial-' + process.pid + '-' + Number(extra));
    await mkdir(directory, { mode: 0o700 });
    const cliPath = join(import.meta.dirname, 'fixtures/jim-metrics-cli.ts');
    const hostPath = '/bin/cat';
    const hash = async (path: string) => createHash('sha256').update(await readFile(path)).digest('hex');
    const audit = { cliPath, hostPath, cliSha256: await hash(cliPath), hostSha256: await hash(hostPath) };
    const account = await DarwinWaitFiles.fresh(directory, audit);
    const instrument = account.instrument(extra ? [process.execPath, cliPath, 'extra-child'] : [process.execPath, cliPath]);
    const plan = privateControl(cwd, instrument.argv);
    Object.assign(plan, { env: instrument.env, terminal: 'pty', writableVolume: cwd, backingImage: join(mounted, 'control.dmg') });
    plan.inventory.evidence = [join(mounted, 'evidence')];
    plan.inventory.backing = [mounted];
    const time = monotonic();
    const sampler = new DarwinSampler(time.now, interval, account);
    const result = await measureTerminal({
      frozen: await freezeMacTrial(plan), info, signal: AbortSignal.timeout(timeout),
      driver: { opening: { phase: Phase.ColdImport, frame: new OracleFrame(Buffer.from('READY')) }, onFrame: session => {
        if (session.timing.rows.length === 1) session.submit({ phase: Phase.Toggle, input: Buffer.from('~'), frame: new OracleFrame(Buffer.from('frame:~!')) });
        else session.done();
      } },
    }, { guard: guardMacTrial, time, sampler, verification: () => null, sink: () => {} });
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
    assert.equal(result.memory.coverage, Coverage.Within, JSON.stringify(result.memory));
    assert.equal(result.valid, true);
    console.log(JSON.stringify({ version: result.version, digest: result.digest, status: result.guard.outcome, valid: result.valid,
      rows: result.rows, seriesLength: result.memory.series.length, lowerBytes: result.memory.lowerBytes,
      upperBytes: result.memory.upperBytes, highWater: result.memory.lifetimes.highWater,
      observedScratchPeakBytes: result.observedScratchPeakBytes, observedLogPeakBytes: result.observedLogPeakBytes }));
  });
