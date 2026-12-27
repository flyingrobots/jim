import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import { cleanGitEnv, git } from './git-fixture-helpers.mjs';
import { shardPartitionProblems } from '../scripts/ci/shard-partition.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHARDS = ['a', 'b'];
const assign = (entries) => new Map(entries);

// #517: the shard runner must refuse a plan that is not a complete partition
// of the discovered specs into non-empty shards.
test('a complete unique partition into non-empty shards has no problems', () => {
  assert.deepEqual(shardPartitionProblems(['x', 'y'], SHARDS, assign([['a', ['x']], ['b', ['y']]])), []);
});

test('an empty shard, a duplicated assignment and an orphaned spec are each reported', () => {
  const cases = [
    [['x'], assign([['a', ['x']], ['b', []]]), ['empty test shard: b']],
    [['x', 'y'], assign([['a', ['x', 'y']], ['b', ['x']]]), ['spec assigned more than once: x']],
    [['x', 'y'], assign([['a', ['x']], ['b', ['x']]]), ['spec assigned more than once: x', 'spec assigned to no shard: y']],
    [['x'], assign([['a', ['x']], ['b', ['ghost']]]), ['assigned spec was not discovered: ghost']],
    [['x', 'y'], assign([['a', ['x']], ['b', ['y']], ['c', ['x']]]), ['unknown test shard: c', 'spec assigned more than once: x']],
  ];
  for (const [discovered, grouped, expected] of cases) {
    assert.deepEqual(shardPartitionProblems(discovered, SHARDS, grouped).sort(), [...expected].sort(), expected.join('; '));
  }
});

// The partition check runs before any profile phase (build included) launches.
test('the profile runner launches no phase when the partition is incomplete', t => {
  const scratch = mkdtempSync(path.join(tmpdir(), 'jedit-shards-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const fixture = path.join(scratch, 'fixture');
  mkdirSync(fixture);
  const foreignGit = path.join(scratch, '.git');
  t.mock.property(process, 'env', cleanGitEnv({ GIT_DIR: foreignGit, GIT_WORK_TREE: scratch }));
  git(fixture, 'init', '--quiet');
  assert.equal(existsSync(foreignGit), false, 'fixture initialization wrote to the inherited GIT_DIR');
  mkdirSync(path.join(fixture, 'spec'));
  writeFileSync(path.join(fixture, 'spec', 'lonely.spec.mjs'), '');
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/profile-check.mjs')], {
    cwd: fixture, encoding: 'utf8', env: cleanGitEnv(),
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /empty test shard: /);
  assert.doesNotMatch(result.stdout, /"phases"/);
});

test('the repository shards form a complete unique partition', () => {
  const result = spawnSync(process.execPath, [path.join(ROOT, 'scripts/ci/verify-test-shards.mjs')], { cwd: ROOT, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
});
