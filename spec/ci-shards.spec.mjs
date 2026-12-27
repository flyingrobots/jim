import './local-shards.ts';
import path from 'node:path';
import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import {
  TEST_SHARDS,
  TEST_SHARD_NAMES,
  discoverSpecFiles,
  specsByShard,
  testShardForSpec,
} from '../scripts/ci/test-shards.mjs';
import { PACKAGE_CHANGE_KINDS, impactForPath, planChangedShards } from '../scripts/ci/changed-shards.mjs';

const TYPESCRIPT_BUILD_SNIPPET = 'node_modules/typescript/bin/' + 'tsc';
const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';
const PACKAGE_JSON_PATH = 'package.json';
const FULL_PREBUILT_TEST_SCRIPT =
  'npm run build && npm run echo:test && npm run test:edict-rope && ' +
  'JEDIT_DIST_PREBUILT=1 node --test --test-concurrency=1 spec/**/*.spec.mjs tests/**/*.spec.mjs';

test('test shard manifest assigns every spec to one non-empty shard', () => {
  const specs = discoverSpecFiles();
  const grouped = specsByShard();
  const assigned = TEST_SHARD_NAMES.reduce((total, shardName) => {
    const shardSpecs = grouped.get(shardName) ?? [];
    assert.ok(shardSpecs.length > 0, `${shardName} should own at least one spec`);
    return total + shardSpecs.length;
  }, 0);

  assert.equal(assigned, specs.length);
  assert.ok(specs.length > 0);
});

test('known specs map to stable shard owners', () => {
  assert.equal(testShardForSpec('spec/title-screen.spec.mjs'), TEST_SHARDS.TitleRendering);
  assert.equal(testShardForSpec('spec/workspace-footer.spec.mjs'), TEST_SHARDS.WorkspaceUi);
  assert.equal(testShardForSpec('spec/jedit-echo-host-witness.spec.mjs'), TEST_SHARDS.EchoAuthority);
  assert.equal(testShardForSpec('spec/graph-rope-contract.spec.mjs'), TEST_SHARDS.ContractApi);
  assert.equal(testShardForSpec('tests/anchor-transform-cycle.spec.mjs'), TEST_SHARDS.CycleProofs);
});

test('planner runs no test shards for docs-only changes', () => {
  const plan = planChangedShards(['docs/method/ci.md']);

  assert.equal(plan.full, false);
  assert.equal(plan.releaseGate, false);
  assert.deepEqual(plan.testShards, []);
});

test('planner routes workspace changes through workspace and Echo authority shards', () => {
  const plan = planChangedShards(['src/app/workspace/runtime.ts']);

  assert.equal(plan.full, false);
  assert.equal(plan.releaseGate, false);
  assert.deepEqual(plan.testShards, [TEST_SHARDS.EchoAuthority, TEST_SHARDS.WorkspaceUi]);
});

test('planner routes Echo authority changes through release gate', () => {
  const plan = planChangedShards(['src/adapters/jedit-echo-runtime.ts']);

  assert.equal(plan.full, false);
  assert.equal(plan.releaseGate, true);
  assert.deepEqual(plan.testShards, [TEST_SHARDS.EchoAuthority, TEST_SHARDS.WorkspaceUi]);
});

test('planner narrows Bijou-only dependency bumps to runtime compatibility shards', () => {
  const plan = planChangedShards(['package.json', 'package-lock.json'], {
    packageChangeKind: PACKAGE_CHANGE_KINDS.BijouOnly,
  });

  assert.equal(plan.full, false);
  assert.equal(plan.releaseGate, true);
  assert.deepEqual(plan.testShards, [
    TEST_SHARDS.ContractApi,
    TEST_SHARDS.EchoAuthority,
    TEST_SHARDS.TitleRendering,
    TEST_SHARDS.WorkspaceUi,
  ]);
  assert.deepEqual(
    plan.reasons.map((reason) => reason.reason),
    ['bijou-dependency-change', 'bijou-dependency-change'],
  );
});

test('planner forces full CI for planner and unknown paths', () => {
  assert.equal(impactForPath('scripts/ci/test-shards.mjs').full, true);
  assert.equal(impactForPath('assets/unknown.bin').full, true);
});

test('planner routes changed specs to their owning shard', () => {
  const plan = planChangedShards(['spec/title-scene.spec.mjs']);

  assert.equal(plan.full, false);
  assert.deepEqual(plan.testShards, [TEST_SHARDS.TitleRendering]);
});

test('spec files use the dist helper instead of per-spec TypeScript builds', () => {
  const offenders = discoverSpecFiles()
    .filter((specPath) => specPath.startsWith('spec/'))
    .filter((specPath) => readFileSync(path.join(REPO_ROOT, specPath), 'utf8').includes(TYPESCRIPT_BUILD_SNIPPET));

  assert.deepEqual(offenders, []);
});

test('local full test scripts use one prebuilt dist pass', () => {
  const packageJson = JSON.parse(readFileSync(path.join(REPO_ROOT, PACKAGE_JSON_PATH), 'utf8'));

  assert.equal(packageJson.scripts['test:all'], FULL_PREBUILT_TEST_SCRIPT);
  assert.equal(packageJson.scripts.test, 'npm run test:all');
  assert.equal(
    packageJson.scripts.check,
    'npm run test:all && npm run quality',
  );
});

test('CI build artifact restores compiled output required by test shards', () => {
  const workflow = readFileSync(path.join(REPO_ROOT, CI_WORKFLOW_PATH), 'utf8');

  assert.match(workflow, /path: \|\s+dist/);
  assert.match(workflow, /name: Download build artifacts\s+uses: actions\/download-artifact@[0-9a-f]{40} # v4\.3\.0\s+with:\s+name: jedit-dist\s+path: dist/);
  assert.match(workflow, /name: Upload native Echo host\s+uses: actions\/upload-artifact@[0-9a-f]{40} # v4\.6\.2\s+with:\s+name: jedit-echo-host/);
  assert.match(workflow, /name: Download native Echo host\s+if: matrix\.shard == 'echo-authority'/);
  assert.match(workflow, /chmod \+x native\/jedit-echo-host\/target\/debug\/jedit-echo-host/);
});
