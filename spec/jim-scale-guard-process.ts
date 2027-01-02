import assert from 'node:assert/strict';
import test from 'node:test';
import { tmpdir } from 'node:os';
import { mkdtempSync, realpathSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { freezeTrial, guardMacTrial, privateControl } from '../scripts/jim-scale-guard/macos.ts';
import { Outcome } from '../scripts/jim-scale-guard/trial.ts';

test('the guarded macOS control caps output, kills its grandchild and preserves unrelated evidence',
  { skip: process.platform !== 'darwin' }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-guard-')));
    try {
      const marker = join(root, 'existing');
      writeFileSync(marker, 'prior');
      const program = [
        "const fs=require('fs'), cp=require('child_process');",
        "try { fs.writeFileSync(process.argv[1],'changed'); process.exit(9); } catch {}",
        "cp.spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'});",
        "process.stdout.write('ready');setInterval(()=>{},1000);",
      ].join('');
      const plan = privateControl(root, [process.execPath, '-e', program, marker]);
      const trial = freezeTrial(plan);
      const controller = new AbortController();
      let output = '';
      const receipt = await guardMacTrial(trial, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]),
        onBytes: (bytes) => { output += bytes.toString(); if (output.includes('ready')) controller.abort(); },
      });
      assert.equal(output, 'ready');
      assert.equal(receipt.outcome, Outcome.Stopped);
      assert.equal(receipt.exit?.quiescent, true, JSON.stringify(receipt));
      assert.equal(readFileSync(marker, 'utf8'), 'prior');
      const louder = freezeTrial({ ...plan, argv: [process.execPath, '-e', "process.stdout.write('x'.repeat(1024))"], streamBytes: 8 });
      let seen = 0;
      const capped = await guardMacTrial(louder, { onBytes: (bytes) => { seen += bytes.length; } });
      assert.equal(capped.outcome, Outcome.Stopped);
      assert.ok(seen <= 8);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

test('a changed manifest or unknown inventory refuses before executing the command', async () => {
  const plan = privateControl(realpathSync(tmpdir()), ['/usr/bin/true']);
  const frozen = freezeTrial(plan);
  const changed = await guardMacTrial({ ...frozen, digest: 'changed' });
  assert.equal(changed.outcome, Outcome.Denied);
  assert.equal(changed.exit, null);
  const missing = freezeTrial({ ...plan, inventory: { ...plan.inventory, evidence: ['/absent/jim-output'] } });
  const refused = await guardMacTrial(missing);
  assert.equal(refused.outcome, Outcome.Denied);
  assert.equal(refused.exit, null);
});

test('portable supervisor reports an actual child exit and its group quiescence', async () => {
  const { launchGroup } = await import('../scripts/jim-scale-guard/group.ts');
  const root = realpathSync(tmpdir());
  const controller = new AbortController();
  const result = await launchGroup({
    argv: [process.execPath, '-e', "process.stdout.write('up');setInterval(()=>{},1000)"],
    env: {}, cwd: root, pty: false, streamBytes: 2,
  }, { onBytes: () => controller.abort() });
  const stop = AbortSignal.any([controller.signal, AbortSignal.timeout(5_000)]);
  if (!stop.aborted) await new Promise<void>(resolve => stop.addEventListener('abort', () => resolve(), { once: true }));
  const exit = await result.group.settle(true);
  assert.equal(result.streamed(), 2);
  assert.deepEqual(exit, { code: null, signal: 'SIGKILL', quiescent: true });
});

test('guarded PTY connects input to the real terminal and delivers incremental frame bytes',
  { skip: process.platform !== 'darwin', timeout: 12_000 }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-guard-pty-')));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5_000);
    try {
      const source = [
        "if (!process.stdin.isTTY || !process.stdout.isTTY) process.exit(3);",
        "process.stdin.setRawMode(true); process.stdin.once('data', b=>{process.stdout.write('FRAME:'+b);process.exit(0)});",
        "process.stdout.write('READY')",
      ].join('');
      const plan = privateControl(root, [process.execPath, '-e', source]);
      plan.terminal = 'pty';
      let input: ((bytes: Uint8Array) => boolean) | undefined;
      let log = '';
      const receipt = await guardMacTrial(freezeTrial(plan), {
        signal: controller.signal, onStarted: session => { input = session.write; },
        onBytes: bytes => {
          log += bytes.toString();
          if (log === 'READY') input?.(Buffer.from('~'));
        },
      });
      assert.equal(log, 'READYFRAME:~', receipt.reason);
      assert.equal(receipt.outcome, Outcome.Completed, receipt.reason);
      assert.equal(receipt.exit?.quiescent, true, JSON.stringify(receipt));
    } finally {
      clearTimeout(timer);
      rmSync(root, { recursive: true, force: true });
    }
  });

test('PTY cancellation reaps the workload and an attempted detached grandchild by PID',
  { skip: process.platform !== 'darwin', timeout: 12_000 }, async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-guard-family-')));
    const signal = AbortSignal.timeout(1500);
    let pid = 0;
    let descendant = 0;
    try {
      const source = [
        "const {spawn}=require('node:child_process');",
        "const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});",
        "console.log('CHILD='+child.pid); setInterval(()=>{},1000);",
      ].join('');
      const plan = privateControl(root, [process.execPath, '-e', source]);
      plan.terminal = 'pty';
      let bytes = '';
      const receipt = await guardMacTrial(freezeTrial(plan), {
        signal, onStarted: session => { pid = session.pid; },
        onBytes: b => { bytes += b.toString(); descendant = Number(/CHILD=(\d+)\r?\n/.exec(bytes)?.[1]); },
      });
      assert.ok(pid > 1 && descendant > 1, bytes);
      assert.equal(receipt.outcome, Outcome.Stopped);
      assert.equal(receipt.exit?.quiescent, true, JSON.stringify(receipt));
      for (const member of [pid, descendant]) assert.throws(() => process.kill(member, 0), { code: 'ESRCH' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

test('product manifests require a verified image, every project account, and exclusive custody', async () => {
  const { validManifest, validPlan, measureKey } = await import('../scripts/jim-scale-guard/manifest.ts');
  const control = privateControl('/worker', ['/usr/bin/true']);
  const product = {
    ...control, profile: 'history-legacy', writableVolume: '/worker', backingImage: '/backing/image.dmg',
    inventory: { build: ['/build'], logs: ['/logs'], data: ['/data'], evidence: ['/receipts'], backing: ['/backing'] },
    lease: { mode: 'product', key: measureKey, job: 'trial', acquisition: 'custody' },
  };
  assert.equal(validPlan(freezeTrial(product)), true);
  assert.equal(validManifest(freezeTrial(product)), false);
  for (const role of Object.keys(product.inventory)) {
    const inventory = { ...product.inventory, [role]: [] };
    assert.equal(validPlan(freezeTrial({ ...product, inventory })), false, role);
  }
  for (const plan of [
    { ...product, writableVolume: null }, { ...product, backingImage: null },
    { ...product, lease: { ...product.lease, acquisition: '' } },
    { ...product, lease: { ...product.lease, key: 'different' } },
    { ...product, lease: control.lease }, { ...control, profile: 'history-legacy' },
  ]) assert.equal(validPlan(freezeTrial(plan)), false);
});

test('overlapping calls using the same product acquisition launch just one trial', async () => {
  const { withTrialSlot } = await import('../scripts/jim-scale-guard/slot.ts');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-slot-')));
  const lane = join(root, 'active');
  const plan = privateControl(root, ['/usr/bin/true']);
  plan.lease = { mode: 'product', key: 'host/services/jim-scale-measurement/', job: 'same-job', acquisition: 'same-acquisition' };
  let count = 0;
  let firstEntered = () => {};
  const entered = new Promise<void>(resolve => { firstEntered = resolve; });
  let finish = () => {};
  const wait = new Promise<void>(resolve => { finish = resolve; });
  const invoke = () => withTrialSlot(structuredClone(plan), lane, async () => plan.lease.acquisition === 'same-acquisition', async owned => {
    assert.equal(await owned(), true);
    count++; firstEntered(); await wait;
    return { exit: { quiescent: true }, outcome: Outcome.Completed };
  });
  try {
    const first = invoke();
    await entered;
    try { await assert.rejects(invoke(), { code: 'EEXIST' }); } finally { finish(); await first; }
    assert.equal(count, 1);
    await invoke();
    assert.equal(count, 2);
  } finally { finish(); rmSync(root, { recursive: true, force: true }); }
});

test('an inventory filesystem omitted from the extra backing list still gates free space', async () => {
  const { backingCensus } = await import('../scripts/jim-scale-guard/storage.ts');
  const plan = privateControl('/owned', ['/usr/bin/true']);
  plan.inventory = { build: ['/build'], data: ['/generated'], logs: ['/logs'], evidence: ['/owned'], backing: ['/extra'] };
  const records = await backingCensus(plan, async path => path === '/logs' ? 1 : 100);
  assert.equal(Math.min(...records.map(record => record.bytes)), 1);
  assert.deepEqual(records.map(record => record.path).sort(), ['/', '/build', '/extra', '/generated', '/logs', '/owned']);
});

test('admission requires the frozen inode and capacity even when mount paths match', async () => {
  const { Storage } = await import('../scripts/jim-scale-guard/storage.ts');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-guard-binding-')));
  const identity = { path: root, device: 1, inode: 7, birthMs: 20, imageBytes: 8192, capacity: 8192, mountDevice: 2, mountedAs: '/dev/disk4' };
  const plan = privateControl(root, ['/usr/bin/true']);
  const storage = new Storage(plan, async () => ({
    imageIdentity: identity, read: async () => ({ used: 0, pending: 0, rewrite: 8192, free: 8192, pressure: false }),
  }));
  try {
    await storage.prepare(identity);
    for (const change of [{ capacity: 16384 }, { inode: 8 }]) {
      await assert.rejects(storage.prepare({ ...identity, ...change }), /image identity or capacity changed/);
    }
  } finally { rmSync(root, { recursive: true, force: true }); }
});
