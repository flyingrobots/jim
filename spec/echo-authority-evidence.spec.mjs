import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const native = 'scripts/jedit-echo-host-witness.mjs';
const reporter = './scripts/ci/authority-reporter.ts';
const witnessSpec = 'spec/jedit-echo-host-witness.spec.mjs';
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'jim-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args, options = {}) => spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: {
      ...process.env, NODE_TEST_CONTEXT: undefined, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: commit,
      JIM_TEST_SHARDS: '["echo-authority"]', JIM_RELEASE_GATE: 'true',
      JIM_NATIVE_EVIDENCE: '', JIM_SHARD_EVIDENCE: '', ...options,
    },
  });
  const file = name => path.join(dir, name + '.json');
  const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
  const witness = env => run([native, '--json'], { JIM_NATIVE_EVIDENCE: file('native'), ...env });
  const shard = (spec = witnessSpec, name = 'echo-authority') => run([
    '--test', '--test-reporter=' + reporter, '--test-reporter-destination=' + file(name), spec,
  ], { JIM_SHARD_EVIDENCE: name });
  return { dir, file, read, run, witness, shard };
}

test('the live native observation binds only opaque execution evidence to this commit', t => {
  const f = fixture(t);
  const result = f.witness();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(f.file('native')), 'release gate did not persist its observation');
  const raw = JSON.parse(result.stdout);
  const part = f.read('native');
  assert.equal(part.build.commit, commit);
  assert.equal(part.gate.native.packageArtifactHash, raw.packageArtifactHash);
  assert.equal(part.gate.native.operation, raw.operation);
  assert.equal(part.gate.native.corridor, raw.corridor);
  assert.equal(part.gate.native.checkpointReceiptId, raw.checkpointReceiptId);
  assert.match(part.gate.native.replaceTickDigest, /^[0-9a-f]{64}$/);
  for (const value of [raw.text, raw.replaceTickId, f.dir]) assert.ok(!JSON.stringify(part).includes(value));
});

test('an unavailable host records a failed required witness without its diagnostic', t => {
  const f = fixture(t);
  const result = f.witness({ JEDIT_ECHO_HOST_BIN: path.join(f.dir, 'private-host-name') });
  assert.notEqual(result.status, 0);
  assert.ok(existsSync(f.file('native')), 'missing failed observation');
  const part = f.read('native');
  assert.deepEqual(part.gate.witnesses, [{ name: 'native-echo-text-witness', outcome: 'failed' }]);
  assert.ok(!JSON.stringify(part).includes('private-host-name'));
});

test('the reporter counts real test events and never copies arbitrary names or messages', t => {
  const f = fixture(t);
  const spec = path.join(f.dir, 'probes.mjs');
  writeFileSync(spec, [
    "import test from 'node:test';",
    "test('pass', () => {});",
    "test('private failure', () => { throw Error('private detail'); });",
    "test.skip('private skip', () => {});",
  ].join('\n'));
  const result = f.shard(spec, 'misc-fast');
  assert.notEqual(result.status, 0);
  assert.ok(existsSync(f.file('misc-fast')), 'missing structured test observations');
  const part = f.read('misc-fast');
  assert.deepEqual(part.gate.counts, { passed: 1, failed: 1, skipped: 1, cancelled: 0, todo: 0 });
  assert.equal(part.gate.outcome, 'failed');
  assert.ok(!JSON.stringify(part).includes('private'));
});
