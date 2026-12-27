import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { canonicalArtifactDigest } from '../edict/replace-range/tests/verification-evidence.mjs';

test('the compiled anchor law has the exact identity required by the evaluator', () => {
  const bytes = readFileSync('edict/anchors/transform.cbor');
  const digest = canonicalArtifactDigest('echo.operation-package/v1', bytes);
  assert.equal(readFileSync('edict/anchors/transform.sha256', 'utf8'), digest.toString('hex') + '\n');
});

test('shipping the compiled law retires the duplicate TypeScript decision', () => {
  assert.equal(existsSync('src/domain/anchor-transform-contract.ts'), false);
});
