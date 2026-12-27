import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';

import { cleanGitEnv, git } from './git-fixture-helpers.mjs';
import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import { TEST_SHARD_NAMES, specsByShard } from '../scripts/ci/test-shards.mjs';

const COMMAND = 'check:sharded';
const TIMEOUT_MS = 30_000;

function runFixture(failure: string) {
  const root = mkdtempSync(join(tmpdir(), 'jim-shards-'));
  try {
    const { scripts } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    assert.ok(scripts[COMMAND], 'local shard command must be registered');
    git(root, 'init', '--quiet');
    symlinkSync(join(REPO_ROOT, 'scripts'), join(root, 'scripts'), 'dir');
    const build = 'node -e "require(\'fs\').mkdirSync(\'built\'); process.exit(Number(process.env.FAIL_BUILD))"';
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { build, [COMMAND]: scripts[COMMAND] } }));
    for (const [name, files] of specsByShard()) {
      const file = join(root, files[0]);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, [
        "import { existsSync, mkdirSync } from 'node:fs';",
        "import assert from 'node:assert/strict';",
        "assert.ok(existsSync('built'));",
        "assert.equal(process.env.JEDIT_DIST_PREBUILT, '1');",
        `assert.equal(process.env.JIM_SHARD_EVIDENCE, '${name}');`,
        `mkdirSync('ran-${name}');`,
        `assert.notEqual(process.env.FAIL_SHARD, '${name}');`,
      ].join('\n'));
    }
    const { NODE_TEST_CONTEXT, ...env } = cleanGitEnv();
    return spawnSync('npm', ['run', COMMAND], {
      cwd: root, encoding: 'utf8', timeout: TIMEOUT_MS,
      env: { ...env, FAIL_BUILD: failure === 'build' ? '1' : '0', FAIL_SHARD: failure, JEDIT_DIST_PREBUILT: '' },
    });
  } finally {
    rmSync(root, { recursive: true });
  }
}

test('local shards share one successful build and report each CI name', () => {
  const result = runFixture('');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  for (const name of TEST_SHARD_NAMES) assert.match(result.stdout, new RegExp(`PASS ${name} [0-9]+ms`));
});

test('a failing shard leaves the remaining results visible and fails the command', () => {
  const [first, ...rest] = TEST_SHARD_NAMES;
  const result = runFixture(first);
  assert.equal(result.status, 1);
  assert.match(result.stdout, new RegExp(`FAIL ${first} [0-9]+ms`));
  for (const name of rest) assert.ok(result.stdout.includes(`PASS ${name} `));
});

test('build failure stops before any shard', () => {
  const result = runFixture('build');
  assert.equal(result.status, 1);
  assert.doesNotMatch(result.stdout, /PASS |FAIL /);
});

test('two shard calls overlap and a slot is reused while the first remains pending', async () => {
  const { runPool } = await import('../scripts/ci/local-pool.ts');
  const gate = Promise.withResolvers<void>();
  const started: string[] = [];
  const pending = runPool(['a', 'b', 'c'], async (name: string) => {
    started.push(name);
    if (name === 'a') await gate.promise;
  });
  assert.deepEqual(started, ['a', 'b']);
  await Promise.resolve();
  assert.deepEqual(started, ['a', 'b', 'c']);
  gate.resolve();
  await pending;
});
