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
      assert.equal(receipt.exit?.quiescent, true);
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
      assert.equal(receipt.exit?.quiescent, true);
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
      assert.equal(receipt.exit?.quiescent, true);
      for (const member of [pid, descendant]) assert.throws(() => process.kill(member, 0), { code: 'ESRCH' });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

test('product manifests require a verified image, every project account, and exclusive custody', async () => {
  const { validManifest, measureKey } = await import('../scripts/jim-scale-guard/manifest.ts');
  const control = privateControl('/worker', ['/usr/bin/true']);
  const product = {
    ...control, profile: 'history-legacy', writableVolume: '/worker', backingImage: '/backing/image.dmg',
    inventory: { build: ['/build'], logs: ['/logs'], data: ['/data'], evidence: ['/receipts'], backing: ['/backing'] },
    lease: { mode: 'product', key: measureKey, job: 'trial', acquisition: 'custody' },
  };
  assert.equal(validManifest(freezeTrial(product)), true);
  for (const role of Object.keys(product.inventory)) {
    const inventory = { ...product.inventory, [role]: [] };
    assert.equal(validManifest(freezeTrial({ ...product, inventory })), false, role);
  }
  for (const plan of [
    { ...product, writableVolume: null }, { ...product, backingImage: null },
    { ...product, lease: { ...product.lease, acquisition: '' } },
    { ...product, lease: { ...product.lease, key: 'different' } },
    { ...product, lease: control.lease }, { ...control, profile: 'history-legacy' },
  ]) assert.equal(validManifest(freezeTrial(plan)), false);
});
