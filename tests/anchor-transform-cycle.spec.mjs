// The behavior cases now run against Echo's pure evaluator in jim/anchors/tests.rs.
import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { decode } from 'cbor-x';
import { stageHostPackages } from '../edict/bounded-read/tests/stage-host-packages.mts';

test('the anchor implementation is a bounded pure package with its own coordinate', () => {
  const law = decode(readFileSync(join(REPO_ROOT, 'edict/anchors/transform.cbor')));
  assert.equal(law.schema, 'echo.operation-package/v1');
  assert.equal(law.package_kind, 'compiler-produced-bounded-pure/v1');
  assert.equal(law.operation_coordinate, 'jedit.text.anchors@1.transform');
});

test('the client still compiles and passes the quality gate without the TypeScript transform', () => {
  for (const args of [
    ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.json', '--noEmit'],
    ['--test', 'spec/anchor-transform.contract.spec.mjs'],
    ['scripts/quality-gate.mjs', '--json'],
  ]) {
    const result = spawnSync(process.execPath, args, { cwd: REPO_ROOT, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});

test('the W9 scratch host receives the pinned anchor law alongside the observer packages', async t => {
  const scratch = mkdtempSync(join(tmpdir(), 'jim-w9-'));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  await stageHostPackages(REPO_ROOT, scratch);
  for (const asset of ['jim/packages/observe.cbor', 'anchors/transform.cbor', 'anchors/transform.sha256']) {
    const source = join('edict', asset);
    assert.deepEqual(readFileSync(join(scratch, source)), readFileSync(join(REPO_ROOT, source)));
  }
});
