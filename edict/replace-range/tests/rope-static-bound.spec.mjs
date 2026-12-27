// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { budgetFindings, declaredBudget, parseStaticBound } from './rope-static-bound.mjs';

const lawpack = JSON.parse(readFileSync(new URL('../rope/edict.lawpack.json', import.meta.url), 'utf8'));
// Echo's v1 ceilings (warp-core EFFECT_STEP_CEILING_V1, EFFECT_ALLOCATION_CEILING_V1); the
// compiler-backed check reads them from the pinned Echo checkout.
const ceilings = { steps: 2 ** 29, allocatedBytes: 256 * 1024 * 1024 };
// The pinned compiler's whole-program bound for the rope application (#436, #465).
const bound = { steps: 62392118, allocatedBytes: 139937694 };

test('the committed rope budget holds the static bound and fits Echo ceilings', () => {
  assert.deepEqual(budgetFindings(bound, declaredBudget(lawpack), ceilings), []);
});

test('a 16 MiB allocation budget is refused on allocatedBytes', () => {
  const budget = { ...declaredBudget(lawpack), allocatedBytes: 16777216 };
  const findings = budgetFindings(bound, budget, ceilings);
  assert.equal(findings.length, 1);
  assert.match(findings[0], /^allocatedBytes: static bound 139937694 exceeds declared budget 16777216/);
});

test('a budget above the step ceiling is refused on steps', () => {
  const budget = { ...declaredBudget(lawpack), steps: Number.MAX_SAFE_INTEGER };
  assert.deepEqual(budgetFindings(bound, budget, ceilings),
    [`steps: declared budget ${Number.MAX_SAFE_INTEGER} exceeds EFFECT_STEP_CEILING_V1 ${2 ** 29}`]);
});

test('the old 16 MiB and 1,048,576-step ceilings refuse the committed budget', () => {
  const findings = budgetFindings(bound, declaredBudget(lawpack), { steps: 1048576, allocatedBytes: 16777216 });
  assert.ok(findings.some((finding) => finding.startsWith('steps: declared budget')));
  assert.ok(findings.some((finding) => finding.startsWith('allocatedBytes: declared budget')));
});

test('the compiler diagnostic parses to the bound', () => {
  assert.deepEqual(parseStaticBound(
    '{"message":"shared-read Core work steps=62392118, allocatedBytes=139937694 exceeds operation budget"}'), bound);
  assert.equal(parseStaticBound('{"message":"cumulative loop work 16 exceeds operation step budget 1"}'), null);
});

test('a committed build counts as compiled only on exit 0 with an ok status event', async () => {
  const { compiledOk } = await import('./rope-static-bound.mjs');
  const ok = '{"checked":1,"command":"build","errors":0,"exitCode":0,"schema":"edict.cli.event/v1","status":"ok","type":"status"}\n';
  assert.equal(compiledOk({ status: 0, output: ok }), true);
  const digest = '{"kind":"InvalidApplicationSourceClosure","message":"DigestMismatch: jedit.text.closure@1","severity":"error","type":"diagnostic"}\n'
    + '{"command":"build","errors":1,"exitCode":2,"status":"error","type":"status"}\n';
  assert.equal(compiledOk({ status: 2, output: digest }), false);
  assert.equal(compiledOk({ status: 0, output: digest }), false);
  assert.equal(compiledOk({ status: 0, output: '' }), false);
});

test('basis-read requires the exact fixture, including its last byte and end of file', async () => {
  const { verifyBasisReadHex } = await import('./basis-read.mts');
  const fixture = readFileSync(new URL('../rope/runtime/fixtures/basis-read-executable-operation-package.hex',
    import.meta.url), 'utf8');
  const rebuilt = Buffer.from(fixture, 'hex');
  const changed = Buffer.from(rebuilt);
  changed[changed.length - 1] ^= 1;
  assert.throws(() => verifyBasisReadHex(rebuilt, changed.toString('hex')), /basis-read.*differs/);
  assert.throws(() => verifyBasisReadHex(rebuilt, fixture + '0'), /basis-read.*differs/);
  verifyBasisReadHex(rebuilt, fixture);
});
