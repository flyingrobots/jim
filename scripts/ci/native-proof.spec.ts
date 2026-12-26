import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkout, checkoutEnv } from './native-checkout.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, replacePackageSha256 } from './authority-observation.ts';
import { traceFromCargo } from './native-trace.ts';

// Synthetic parser input. The Rust witness owns the live values.
function sample() {
  const before = digest('abcabc');
  const commit = digest('commit');
  return {
    coordinate: 'jedit.text.replace_range@2.replaceRange',
    packageSha256: replacePackageSha256(),
    packageAdmission: digest('admission'), invocationAdmission: digest('accepted'),
    invocation: digest('invocation'), receipt: digest('receipt'), commit, tip: commit,
    before, after: digest('abc!'), text: 'abc!',
    legacy: { before, after: before, code: 'generated-operation-unavailable' },
    missingPackage: { before, after: before, code: 'echo-obstructed', reason: 'OperationUnavailable' },
  };
}

function cargo(record: object) {
  return 'running 1 test\nGATE_E ' + JSON.stringify(record) + '\n';
}

test('Gate E requires exactly one observed native operation', () => {
  const output = cargo(sample());
  assert.deepEqual(traceFromCargo(output), sample());
  assert.throws(() => traceFromCargo('running 0 tests'));
  assert.throws(() => traceFromCargo(output + output));
});

test('Gate E rejects a direct edit and incomplete or inconsistent evidence', () => {
  const trace = sample();
  for (const change of [
    { coordinate: 'legacy' }, { packageSha256: digest('other') },
    { packageAdmission: undefined }, { invocationAdmission: undefined }, { invocation: undefined },
    { receipt: undefined }, { tip: digest('other') }, { after: trace.before }, { text: 'wrong' },
    { legacy: undefined }, { missingPackage: undefined },
    { legacy: { ...trace.legacy, after: trace.after } },
    { missingPackage: { ...trace.missingPackage, reason: 'BasisMismatch' } },
    { missingPackage: { ...trace.missingPackage, after: trace.after } },
  ]) {
    assert.throws(() => traceFromCargo(cargo({ ...trace, ...change })), JSON.stringify(change));
  }
});

test('Gate E accepts the serial libtest prefix only for this witness', () => {
  const line = cargo(sample()).split('\n')[1];
  const serial = 'test host::gate_e::native_trace ... ' + line;
  assert.deepEqual(traceFromCargo(serial), sample());
  assert.throws(() => traceFromCargo('test other ... ' + line));
  assert.throws(() => traceFromCargo(serial + '\n' + line));
});

test('Gate E explains the failing input on stderr', () => {
  const result = spawnSync(process.execPath, ['scripts/ci/native-proof.ts'], {
    env: { ...process.env, EDICT_REPO: '' }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.equal(JSON.parse(result.stdout).verdict, 'fail');
  assert.match(result.stderr, /EDICT_REPO/);
});

test('a replacement tree cannot stand in for a pinned Git checkout', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-pins-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('git', [
    '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', ...args,
  ], { cwd, env: checkoutEnv(), encoding: 'utf8' }).trim();
  git('init', '--quiet');
  const commit = () => git('commit-tree', git('write-tree'), '-m', 'fixture');
  const pin = commit();
  git('update-ref', 'HEAD', pin);
  assert.equal(checkout(cwd, pin), pin);
  writeFileSync(join(cwd, 'input'), 'other contents');
  git('add', 'input');
  git('replace', pin, commit());
  if (!process.env['GIT_NO_REPLACE_OBJECTS']) assert.equal(git('status', '--porcelain'), '');
  assert.throws(() => checkout(cwd, pin), /clean pinned checkout/);
});
