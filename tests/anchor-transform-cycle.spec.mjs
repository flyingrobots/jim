// The behavior cases now run against Echo's pure evaluator in jim/anchors/tests.rs.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { decode } from 'cbor-x';

test('the anchor implementation is a bounded pure package with its own coordinate', () => {
  const law = decode(readFileSync('edict/anchors/transform.cbor'));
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
    const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr || result.stdout);
  }
});
