import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { buildReferenceGraph, commitReferenceGraph } from '../scripts/ci/blast-radius.mjs';
import { changedPaths, planChangedShards } from '../scripts/ci/changed-shards.mjs';
import { TEST_SHARD_NAMES, discoverSpecFiles } from '../scripts/ci/test-shards.mjs';

// Each of these is an input of a Rust, Edict or Echo job, part of the planner itself, or a path
// the planner cannot place. All of them must run everything.
const EVERYTHING_PATHS = Object.freeze([
  'scripts/ci/changed-shards.mjs',
  'scripts/ci/blast-radius.mjs',
  'scripts/ci/test-shards.mjs',
  'scripts/ci/frozen-paths.mjs',
  'scripts/ci/echo-no-text-intrinsic.mjs',
  '.github/workflows/ci.yml',
  'native/jedit-echo-host/src/lib.rs',
  'native/jedit-echo-host/Cargo.lock',
  'native/README.md',
  'edict/replace-range/edict.toolchain-lock.json',
  'edict/bounded-read/low-u/mutation.sh',
  'edict/bounded-read/tests/ci-wiring.spec.mjs',
  'contracts/jedit/replace-range.json',
  'package.json',
  'package-lock.json',
  'tsconfig.json',
  // Read by the Edict chains from outside `edict/`.
  'src/adapters/bounded-read-proof.ts',
  'tests/support/replace-range-schema-2/edit-schedule.mts',
  'scripts/deps/echo-edict-relock.mjs',
  // Nothing reads these, or they no longer exist.
  'new-top-level-file.txt',
  'website/index.html',
  'src/webhook/handler.ts',
  // Ambiguous spellings.
  'src/web/../app/workspace/runtime.ts',
  '/docs/method/ci.md',
  'docs//method/ci.md',
]);

const APPLICATION_PATHS = Object.freeze([
  'src/main.ts',
  'src/app/workspace/runtime.ts',
  'src/web/canvas-presenter.ts',
  'spec/footer-review.spec.mjs',
  'tests/web-presenter.spec.mjs',
  'translations.json',
]);

const DOCS_PATHS = Object.freeze([
  'docs/method/ci.md', 'docs/design/0001-anything.md', 'docs/removed-page.md',
  'README.md', 'AGENTS.md', 'ADVANCED_GUIDE.md', 'LICENSE', 'prototypes/README.md',
]);

test('every input of the Rust, Edict and Echo jobs runs everything', () => {
  for (const name of EVERYTHING_PATHS) {
    const plan = planChangedShards([name]);
    assert.equal(plan.full, true, name);
    assert.equal(plan.heavy, true, name);
    assert.equal(plan.code, true, name);
    assert.equal(plan.releaseGate, true, name);
    assert.deepEqual(plan.testShards, [...TEST_SHARD_NAMES], name);
    assert.deepEqual(plan.specs, discoverSpecFiles(), name);
  }
});

test('application changes skip the Rust, Edict and Echo jobs but still build and test', () => {
  for (const name of APPLICATION_PATHS) {
    const plan = planChangedShards([name]);
    assert.equal(plan.heavy, false, name);
    assert.equal(plan.full, false, name);
    assert.equal(plan.code, true, name);
    assert.ok(plan.specs.length > 0, name);
  }
});

const REMOVED = 'src/ui/removed-module.ts';
const FORMER_READER = 'spec/title-scene.spec.mjs';

/** The base commit's files, where `readers` import the module this change removes. */
function baseWith(...readers) {
  const files = Object.fromEntries(readers.map((name) => [name, `import '/${REMOVED}';`]));
  return () => buildReferenceGraph([REMOVED, ...readers], (name) => files[name] ?? '');
}

test('a deleted application file runs the specs that reached it before the change', () => {
  const plan = planChangedShards([REMOVED], { baseGraph: baseWith(FORMER_READER, 'spec/deleted-too.spec.mjs') });
  assert.deepEqual([plan.full, plan.heavy, plan.code, plan.specs], [false, false, true, [FORMER_READER]]);
});

test('a deleted file runs everything when the base knows no reader, an Edict job loaded it, or there is no base', () => {
  assert.equal(planChangedShards([REMOVED], { baseGraph: baseWith() }).full, true);
  assert.equal(planChangedShards([REMOVED], { baseGraph: baseWith(FORMER_READER, 'edict/tests/reader.mjs') }).full, true);
  assert.equal(planChangedShards([REMOVED]).full, true);
  assert.equal(planChangedShards(['native/removed.rs'], { baseGraph: baseWith(FORMER_READER) }).full, true);
});

test('documentation alone builds nothing and tests nothing', () => {
  for (const paths of [...DOCS_PATHS.map((name) => [name]), DOCS_PATHS]) {
    const plan = planChangedShards(paths);
    assert.deepEqual(
      [plan.code, plan.heavy, plan.releaseGate, plan.testShards, plan.specs],
      [false, false, false, [], []],
      paths.join(),
    );
  }
});

test('one everything path among documentation runs everything, in either order', () => {
  for (const name of EVERYTHING_PATHS) {
    assert.equal(planChangedShards([...DOCS_PATHS, name]).full, true, name);
    assert.equal(planChangedShards([name, ...DOCS_PATHS]).full, true, name);
  }
});

test('an empty change is ambiguous and runs everything', () => {
  assert.equal(planChangedShards([]).full, true);
});

test('leading dot-slash and backslashes are normalised before a path is placed', () => {
  assert.equal(planChangedShards(['./docs/method/ci.md']).code, false);
  assert.equal(planChangedShards(['docs\\method\\ci.md']).code, false);
});

function git(directory, ...args) {
  const result = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
    cwd: directory,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

test('moving a heavy-job input into a documentation directory still reports the source path', () => {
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

test('a commit graph still knows the readers of a file deleted since', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'jedit-commit-graph-'));
  try {
    git(directory, 'init', '-q', '-b', 'main');
    for (const folder of ['src', 'spec']) mkdirSync(path.join(directory, folder));
    writeFileSync(path.join(directory, 'src', 'a.ts'), "export const wide = '編集…';\n");
    writeFileSync(path.join(directory, 'src', 'b.ts'), "import './a.js';\n");
    writeFileSync(path.join(directory, 'spec', 'b.spec.mjs'), "import '../src/b.ts';\n");
    git(directory, 'add', '-A');
    git(directory, 'commit', '-q', '-m', 'base');
    const base = git(directory, 'rev-parse', 'HEAD');
    rmSync(path.join(directory, 'src', 'a.ts'));
    assert.deepEqual(commitReferenceGraph(base, directory).dependentsOf('src/a.ts'), ['src/a.ts', 'src/b.ts', 'spec/b.spec.mjs']);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
