import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { ensureDistBuilt, REPO_ROOT } from './dist-helpers.mjs';
import { cleanGitEnv, git } from './git-fixture-helpers.mjs';
import { TEST_SHARDS } from '../scripts/ci/test-shards.mjs';

function scratch(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-timing-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const external = join(cwd, 'external.git');
  t.mock.property(process, 'env', cleanGitEnv({ GIT_DIR: external, GIT_WORK_TREE: cwd }));
  git(cwd, 'init', '--quiet');
  assert.equal(existsSync(external), false, 'init used the inherited Git directory');
  return cwd;
}

function run(cwd, args) {
  const env = cleanGitEnv({ JEDIT_DIST_PREBUILT: '1' });
  delete env.NODE_TEST_CONTEXT;
  delete env.JIM_SHARD_FILE;
  delete env.GITHUB_STEP_SUMMARY;
  return spawnSync(process.execPath, args, { cwd, env, encoding: 'utf8' });
}

test('cycle reporter times passing and failing files once and preserves failure', t => {
  const cwd = scratch(t);
  symlinkSync(resolve(REPO_ROOT, 'scripts'), join(cwd, 'scripts'), 'dir');
  for (const dir of ['spec', 'tests']) mkdirSync(join(cwd, dir));
  for (const name of ['contract', 'echo', 'misc', 'title', 'editor']) {
    writeFileSync(join(cwd, 'spec', name + '.spec.mjs'), '');
  }
  writeFileSync(join(cwd, 'tests', 'a.spec.mjs'), "import test from 'node:test'; test('ok', () => {});");
  writeFileSync(join(cwd, 'tests', 'b.spec.mjs'), "import test from 'node:test'; test('bad', () => {throw Error()});");
  const result = run(cwd, ['scripts/ci/run-shard.mjs', TEST_SHARDS.CycleProofs]);
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /not ok .*bad/);
  assert.deepEqual(result.stderr.match(/^# tests\/\w\.spec\.mjs \d+ms$/gm)?.sort().map(line => line.split(' ')[1]),
    ['tests/a.spec.mjs', 'tests/b.spec.mjs'], result.stderr);
});

test('column intersections run with real prebuilt output and no local compiler', async t => {
  await ensureDistBuilt();
  const cwd = scratch(t);
  symlinkSync(resolve(REPO_ROOT, 'dist'), join(cwd, 'dist'), 'dir');
  const result = run(cwd, ['--test', resolve(REPO_ROOT, 'tests/column-intersection.spec.mjs')]);
  assert.equal(result.status, 0, result.stdout + result.stderr);
});
