import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';

const SCRIPT_PATH = path.resolve(REPO_ROOT, 'scripts/jedit-echo-host-witness.mjs');
const WITNESS_TIMEOUT_MS = 120_000;

test('Echo host witness proves a committed Jim key and identical recovery', () => {
  const result = runWitness();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, true);
  assert.equal(report.corridor, 'jim-observer-replay');
  const { initial, committed, recovered } = report;
  assert.deepEqual([initial.text, initial.sequence, initial.register], ['abc', 0, '']);
  assert.deepEqual([committed.text, committed.sequence, committed.register], ['bc', 1, 'a']);
  assert.notEqual(initial.basis, committed.basis);
  assert.deepEqual(recovered, { ...committed, requestId: 1 });
  assert.equal(committed.evidence.order, 1);
  for (const key of ['receipt', 'release', 'reading', 'attempt', 'observation']) {
    assert.match(committed.evidence[key], /^[a-f0-9]{64}$/, key);
  }
  assert.equal(report.legacy.code, 'invalid-protocol-request');
  assert.equal(report.patch.code, 'invalid-protocol-request');
  const { workspace } = report;
  assert.equal(workspace.isolated, true);
  assert.notEqual(workspace.initialHeadId, workspace.headId);
  for (const key of ['bufferId', 'receiptId', 'readingId', 'commitId', 'initialHeadId', 'headId']) {
    assert.match(workspace[key], /^[a-f0-9]{64}$/, key);
  }
  const lock = JSON.parse(readFileSync('edict/replace-range/rope/edict.build-lock.json', 'utf8'));
  assert.equal(workspace.packageSha256, lock.packageSha256);
});
test('Echo host witness fails closed when the native host is unavailable', t => {
  const dir = mkdtempSync(path.join(tmpdir(), 'jim-binary-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const other = path.join(dir, 'other-host');
  copyFileSync('native/jedit-echo-host/target/debug/jedit-echo-host', other);
  assert.notEqual(runWitness({ JEDIT_ECHO_HOST_BIN: other }).status, 0);
  const result = runWitness({
    JEDIT_ECHO_HOST_BIN: path.resolve('missing-jedit-echo-host'),
  });

  assert.notEqual(result.status, 0);
  const report = JSON.parse(result.stdout);
  assert.equal(report.ok, false);
  assert.equal(report.operation, 'native-echo-text-witness');
  assert.match(report.message, /Echo host/i);
});

test('the CI release gate delegates to the real Echo host witness', () => {
  const packageDocument = JSON.parse(readFileSync('package.json', 'utf8'));

  assert.equal(packageDocument.scripts['release-gate:jedit-echo'], 'npm run witness:echo');
});

function runWitness(environment = {}) {
  return spawnSync(process.execPath, [SCRIPT_PATH, '--json'], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    env: {
      ...process.env,
      ...environment,
    },
    timeout: WITNESS_TIMEOUT_MS,
  });
}
