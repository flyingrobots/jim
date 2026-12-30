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
import { PACKAGE_CHANGE_KINDS, planChangedShards } from '../scripts/ci/changed-shards.mjs';

const TYPESCRIPT_BUILD_SNIPPET = 'node_modules/typescript/bin/' + 'tsc';
const TITLE_SPEC = 'spec/title-scene.spec.mjs';
// These shards hold checks that read every spec file.
const SPEC_READER_SHARDS = [TEST_SHARDS.CycleProofs, TEST_SHARDS.MiscFast];
const ECHO_SPEC = 'spec/jim-range-client.spec.mjs';
const CI_WORKFLOW_PATH = '.github/workflows/ci.yml';
const PACKAGE_JSON_PATH = 'package.json';
const FULL_PREBUILT_TEST_SCRIPT =
  'npm run build && npm run echo:test && npm run test:edict-rope && ' +
  'node scripts/ci/local-shards.ts';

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

test('planner selects exactly the specs that reach an application change', () => {
  const plan = planChangedShards(['src/ui/title-scene-math.ts']);

  assert.equal(plan.full, false);
  assert.ok(plan.specs.includes('spec/focused-graft-drawer.spec.mjs'));
  assert.ok(!plan.specs.includes(ECHO_SPEC));
  assert.ok(plan.specs.length < discoverSpecFiles().length);
  assert.deepEqual(plan.testShards, TEST_SHARD_NAMES.filter((name) => plan.specs.some((spec) => testShardForSpec(spec) === name)));
});

test('planner runs the release gate only when the host witness loads the change', () => {
  assert.equal(planChangedShards(['scripts/jedit-echo-host-witness.mjs']).releaseGate, true);
  assert.equal(planChangedShards(['src/ui/title-scene-math.ts']).releaseGate, false);
});

test('a plan that runs the Echo authority shard always includes its required witness', () => {
  const plan = planChangedShards([ECHO_SPEC]);

  assert.ok(plan.testShards.includes(TEST_SHARDS.EchoAuthority));
  assert.ok(plan.specs.includes('spec/jedit-echo-host-witness.spec.mjs'));
});

test('planner narrows Bijou-only dependency bumps to runtime compatibility shards', () => {
  const plan = planChangedShards(['package.json', 'package-lock.json'], {
    packageChangeKind: PACKAGE_CHANGE_KINDS.BijouOnly,
  });

  assert.equal(plan.full, false);
  assert.equal(plan.heavy, true);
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

test('planner runs a changed spec and the checks that read every spec', () => {
  const plan = planChangedShards([TITLE_SPEC]);

  assert.equal(plan.full, false);
  assert.ok(plan.specs.includes(TITLE_SPEC));
  assert.ok(plan.specs.includes('spec/quality-gate.spec.mjs'));
  assert.deepEqual(plan.testShards.filter((shard) => !SPEC_READER_SHARDS.includes(shard)), [TEST_SHARDS.TitleRendering]);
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
