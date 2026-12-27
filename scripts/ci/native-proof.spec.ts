import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkout, checkoutEnv } from './native-checkout.ts';
import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from './authority-observation.ts';
import { ObserverReport, packagesSha256, RELEASE } from './native-trace.ts';

function sample() {
  const initial = {
    kind: 'projection', requestId: 1, text: 'abc', sequence: 0, basis: digest('initial'),
    mode: 'normal', pending: '', cursor: 0, register: '', evidence: null,
  };
  const committed = {
    ...initial, requestId: 4, text: 'bc', sequence: 1, register: 'a', basis: digest('changed'),
    evidence: {
      attempt: digest('attempt'), release: RELEASE, receipt: digest('receipt'), order: 1,
      edit: { priorHead: digest('prior'), head: digest('next'), start: 0, priorEnd: 1, resultEnd: 0 },
      reading: digest('reading'), observation: digest('observation'),
    },
  };
  const legacy = { kind: 'obstructed', requestId: 2, code: 'invalid-protocol-request', message: 'Jim refused the request' };
  const workspace = {
    bufferId: digest('buffer'), initialHeadId: digest('opening'), headId: digest('changed head'),
    receiptId: digest('applied'), commitId: digest('commit'), readingId: digest('reading'),
    packageSha256: JSON.parse(readFileSync('edict/replace-range/rope/edict.build-lock.json', 'utf8')).packageSha256,
    isolated: true,
  };
  return {
    ok: true, corridor: 'jim-observer-replay', workspace, packagesSha256: packagesSha256(),
    initial, committed, legacy, patch: { ...legacy, requestId: 3 }, recovered: { ...committed, requestId: 1 },
  };
}

test('Gate E accepts one committed key with the exact restarted projection', () => {
  const trace = sample();
  assert.deepEqual(ObserverReport.parse(trace), trace);
  for (const change of [
    { workspace: undefined }, { workspace: { ...trace.workspace, isolated: false } },
    { workspace: { ...trace.workspace, packageSha256: digest('wrong') } },
    { workspace: { ...trace.workspace, headId: trace.workspace.initialHeadId } },
    { workspace: { ...trace.workspace, receiptId: undefined } }, { packagesSha256: digest('other') }, { legacy: undefined },
    { patch: trace.legacy }, { legacy: { ...trace.legacy, code: 'other' } },
    { initial: { ...trace.initial, basis: trace.committed.basis } }, { operation: 'replace' },
    { recovered: trace.committed }, { recovered: { ...trace.recovered, register: 'b' } },
  ]) assert.equal(ObserverReport.safeParse({ ...trace, ...change }).success, false, JSON.stringify(change));
});

test('Gate E rejects inconsistent recovery and identical but invalid commits', () => {
  const trace = sample();
  for (const change of [
    { sequence: 2 }, { text: 'wrong' }, { register: '' }, { basis: trace.initial.basis },
    { evidence: { ...trace.committed.evidence, release: digest('other') } },
    { evidence: { ...trace.committed.evidence, receipt: undefined } },
    { evidence: { ...trace.committed.evidence, order: 0 } },
  ]) {
    const committed = { ...trace.committed, ...change };
    const recovered = { ...trace.recovered, ...change };
    assert.equal(ObserverReport.safeParse({ ...trace, committed, recovered }).success, false, JSON.stringify(change));
  }
  for (const key of ['attempt', 'receipt', 'reading', 'observation']) {
    const recovered = { ...trace.recovered, evidence: { ...trace.recovered.evidence, [key]: digest('other') } };
    assert.equal(ObserverReport.safeParse({ ...trace, recovered }).success, false, key);
  }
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
