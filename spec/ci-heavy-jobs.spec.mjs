import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { changedPaths, planChangedShards } from '../scripts/ci/changed-shards.mjs';
import { TEST_SHARD_NAMES } from '../scripts/ci/test-shards.mjs';
import { classifyHeaviness } from '../scripts/ci/heavy-paths.mjs';

// E5 (owner rulings 2026-12-07): faster, not lighter. The Rust, Edict and Echo jobs are skipped
// only when every changed path is on the light allowlist; anything else, including a change to
// the filter itself, runs them.
const LIGHT_PATHS = Object.freeze([
  'src/web/canvas-presenter.ts',
  'src/web/mount-jim-browser.ts',
  'src/adapters/web/web-filesystem.ts',
  'tests/web-presenter.spec.mjs',
  'docs/method/ci.md',
  'docs/design/0001-anything.md',
  'README.md',
  'ARCHITECTURE.md',
  'site/index.html',
  'site/assets/demo.js',
]);

const HEAVY_PATHS = Object.freeze([
  // The filter and the gate that reads it.
  'scripts/ci/changed-shards.mjs',
  'scripts/ci/test-shards.mjs',
  'scripts/ci/echo-no-text-intrinsic.mjs',
  '.github/workflows/ci.yml',
  '.github/workflows/pr-changelog.yml',
  '.github/PULL_REQUEST_TEMPLATE.md',
  'spec/ci-heavy-jobs.spec.mjs',
  'edict/bounded-read/tests/ci-wiring.spec.mjs',
  'scripts/quality-gate.mjs',
  'quality-baseline.json',
  // The inputs of the heavy jobs.
  'native/jedit-echo-host/src/lib.rs',
  'native/jedit-echo-host/Cargo.lock',
  'edict/replace-range/edict.toolchain-lock.json',
  'edict/bounded-read/low-u/mutation.sh',
  'contracts/jedit/replace-range.json',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  // Application code and anything the planner does not recognise.
  'src/app/workspace/runtime.ts',
  'src/main.ts',
  'CHANGELOG.md',
  'AGENTS.md',
  'translations.json',
  'new-top-level-file.txt',
  'sitemap/index.html',
  'website/index.html',
  'src/webhook/handler.ts',
  'docs-extra/notes.md',
  'src/web/../app/workspace/runtime.ts',
  'tests/web-presenter.txt',
  'tests/web/nested.spec.mjs',
]);

test('every light path alone skips the heavy jobs', () => {
  for (const path of LIGHT_PATHS) {
    assert.equal(classifyHeaviness([path]).heavy, false, path);
  }
});

test('every heavy path alone runs the heavy jobs', () => {
  for (const path of HEAVY_PATHS) {
    assert.equal(classifyHeaviness([path]).heavy, true, path);
  }
});

test('a change of only light paths is light, whatever their mix', () => {
  assert.equal(classifyHeaviness(LIGHT_PATHS).heavy, false);
});

test('one heavy path among light ones makes the change heavy', () => {
  for (const heavy of HEAVY_PATHS) {
    assert.equal(classifyHeaviness([...LIGHT_PATHS, heavy]).heavy, true, heavy);
    assert.equal(classifyHeaviness([heavy, ...LIGHT_PATHS]).heavy, true, heavy);
  }
});

test('an empty change is ambiguous and runs the heavy jobs', () => {
  assert.equal(classifyHeaviness([]).heavy, true);
});

test('paths with traversal, backslashes or a leading dot-slash are normalised before the allowlist', () => {
  assert.equal(classifyHeaviness(['./docs/method/ci.md']).heavy, false);
  assert.equal(classifyHeaviness(['docs\\method\\ci.md']).heavy, false);
  assert.equal(classifyHeaviness(['docs/../src/app/workspace/runtime.ts']).heavy, true);
  assert.equal(classifyHeaviness(['site/../scripts/ci/changed-shards.mjs']).heavy, true);
  assert.equal(classifyHeaviness(['/docs/method/ci.md']).heavy, true);
});

test('every path carries its own reason, so the summary can show why a change was heavy', () => {
  const { reasons } = classifyHeaviness(['docs/method/ci.md', 'scripts/ci/changed-shards.mjs']);
  assert.deepEqual(
    reasons.map(({ path, light }) => [path, light]),
    [
      ['docs/method/ci.md', true],
      ['scripts/ci/changed-shards.mjs', false],
    ],
  );
  for (const { reason } of reasons) {
    assert.equal(typeof reason, 'string');
    assert.ok(reason.length > 0);
  }
});

test('the plan carries the verdict', () => {
  assert.equal(planChangedShards(['docs/method/ci.md']).heavy, false);
  assert.equal(planChangedShards(['site/index.html']).heavy, false);
  assert.equal(planChangedShards(['src/web/canvas-presenter.ts']).heavy, false);
  assert.equal(planChangedShards(['src/app/workspace/runtime.ts']).heavy, true);
});

test('web and site changes run every shard and no release gate, without becoming a full plan', () => {
  for (const path of ['src/web/canvas-presenter.ts', 'src/adapters/web/web-filesystem.ts', 'site/index.html']) {
    const plan = planChangedShards([path]);
    assert.equal(plan.full, false, path);
    assert.equal(plan.releaseGate, false, path);
    assert.deepEqual(plan.testShards, [...TEST_SHARD_NAMES], path);
  }
});

test('a plan that is full is heavy, whatever the paths', () => {
  assert.equal(planChangedShards(['docs/method/ci.md', '.github/workflows/ci.yml']).full, true);
  assert.equal(planChangedShards(['docs/method/ci.md', '.github/workflows/ci.yml']).heavy, true);
  assert.equal(planChangedShards([]).heavy, true);
});

test('the filter never classifies its own files as light', () => {
  const filterFiles = [
    'scripts/ci/changed-shards.mjs',
    'scripts/ci/test-shards.mjs',
    'scripts/ci/frozen-paths.mjs',
    '.github/workflows/ci.yml',
  ];
  for (const path of filterFiles) {
    assert.equal(planChangedShards([path]).heavy, true, path);
  }
});

function git(directory, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd: directory,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test('moving a heavy-job input into a light directory still reports the source path', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'jedit-rename-'));
  try {
    git(directory, 'init', '-q', '-b', 'main');
    mkdirSync(path.join(directory, 'native'));
    mkdirSync(path.join(directory, 'docs'));
    writeFileSync(path.join(directory, 'native', 'host.rs'), 'fn main() {}\n'.repeat(20));
    git(directory, 'add', '.');
    git(directory, 'commit', '-q', '-m', 'base');
    const base = git(directory, 'rev-parse', 'HEAD');
    renameSync(path.join(directory, 'native', 'host.rs'), path.join(directory, 'docs', 'host.md'));
    git(directory, 'add', '-A');
    git(directory, 'commit', '-q', '-m', 'move');
    const paths = changedPaths(base, 'HEAD', directory);
    assert.deepEqual([...paths].sort(), ['docs/host.md', 'native/host.rs']);
    assert.equal(planChangedShards(paths).heavy, true);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
