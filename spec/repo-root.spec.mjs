import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT, discoverRepoRoot } from './dist-helpers.mjs';

test('the repo root is discovered, not assumed from the launch directory', () => {
  assert.equal(discoverRepoRoot(path.join(REPO_ROOT, 'spec')), REPO_ROOT);
  assert.equal(discoverRepoRoot(path.join(REPO_ROOT, 'src', 'ui')), REPO_ROOT);
});

test('discovery falls back to the given directory outside a work tree', () => {
  assert.equal(discoverRepoRoot('/'), '/');
});

function launch(script, cwd, env = process.env) {
  return spawnSync(process.execPath, [path.join(REPO_ROOT, script)], { cwd, env, encoding: 'utf8' });
}

test('nested shard inventory matches the checkout inventory', () => {
  const script = 'scripts/ci/verify-test-shards.mjs';
  const root = launch(script, REPO_ROOT);
  const nested = launch(script, path.join(REPO_ROOT, 'spec'));
  assert.equal(root.status, 0, root.stderr);
  assert.equal(nested.status, 0, nested.stderr);
  assert.equal(nested.stdout, root.stdout);
});

test('checkout discovery explains a missing Git executable', () => {
  const result = launch('spec/dist-helpers.mjs', REPO_ROOT, { PATH: '' });
  assert.match(result.stderr, /install Git/);
  assert.equal(result.status, 1);
});

test('checkout discovery explains a launch outside a work tree', () => {
  const result = launch('spec/dist-helpers.mjs', path.parse(REPO_ROOT).root, { PATH: process.env.PATH });
  assert.match(result.stderr, /run inside a Git checkout/);
  assert.equal(result.status, 1);
});
