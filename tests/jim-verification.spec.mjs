import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';

function verify(fault = '') {
  const root = mkdtempSync(join(tmpdir(), 'verification-'));
  try {
    mkdirSync(join(root, 'schemas/edict-provider/package/v1'), { recursive: true });
    const env = { ...process.env, TMPDIR: root, ECHO_REPO: root, EDICT_REPO: root, RUST_TOOLCHAIN: 'fixture', FAULT: fault };
    const args = ['--import', './tests/jim-compiler.mts', 'tests/jim-verification-fixture.mts'];
    const result = spawnSync(process.execPath, args, { cwd: REPO_ROOT, env, encoding: 'utf8', timeout: 30000 });
    if (result.error) throw result.error;
    const eventFile = join(root, 'events');
    assert.ok(existsSync(eventFile), result.stderr || 'Compiler emitted no events');
    const events = readFileSync(eventFile, 'utf8').trim().split('\n').map(line => JSON.parse(line));
    const dispatch = JSON.parse(readFileSync(join(root, 'dispatch'), 'utf8'));
    return { ...result, events, dispatch };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('verification builds once and overlaps two isolated checks across the serial package set', () => {
  const { status, stderr, events, dispatch } = verify();
  assert.equal(status, 0, stderr);
  // #928 bounds all live workers, including those outside the compiler call.
  assert.deepEqual(dispatch, { initial: 2, peak: 2, outstanding: 0 });
  const [compiler, lawpack, branch, ...apps] = events;
  assert.deepEqual([compiler.name, lawpack.name], ['compiler', 'lawpack']);
  assert.equal(branch.name, 'lawpack');
  const expected = ['request', 'observe', 'decide', 'apply', 'settle', 'resolve',
    'selectToggle', 'checkToggle', 'reportStop', 'branchRequest', 'branchObserve', 'branchDecide',
    'branchApply', 'branchSettle', 'branchResolve', 'transform', 'preview'];
  assert.deepEqual(apps.map(app => app.name).sort(), expected.sort());
  assert.equal(Math.max(...apps.map(app => app.active)), 2);
  assert.equal(new Set(apps.map(app => app.cwd)).size, expected.length);
});

const failures = [
  ['failure', /observer application build failed/],
  ['mismatch', /request differs/],
  ['missing receipt', /request verification failed [()]exit 0/],
];
for (const [fault, diagnostic] of failures) {
  test('verification rejects ' + fault, () => {
    const { status, stderr } = verify(fault);
    assert.equal(status, 1, stderr);
    assert.match(stderr, diagnostic);
  });
}
