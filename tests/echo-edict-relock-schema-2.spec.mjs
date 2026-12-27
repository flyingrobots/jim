// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// The relock's schema-2 rebaseline (#409): one relock moves the retained-oracle
// pin and the fixture artifact, and refuses a relock that moves any case.
import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { rebaselineSchema2 } from '../scripts/deps/echo-edict-relock.mjs';

const ROOT = REPO_ROOT;
const SPEC = readFileSync(path.join(ROOT, 'tests/replace-range-schema-2-fixtures.spec.mjs'), 'utf8');
const ORACLE = readFileSync(path.join(ROOT, 'contracts/jedit/lawpacks/replace-range-v1/replace-range-v1.oracle.json'));
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const pinIn = (source) => source.match(/const RETAINED_ORACLE_SHA256 = '([0-9a-f]{64})';/)[1];

// A relocked oracle: same cases, new provenance (the sourceSet digest moves with the host's Cargo files).
function relockedOracle(mutateCases = () => {}) {
  const oracle = JSON.parse(ORACLE.toString('utf8'));
  oracle.sourceSet.digestHex = 'ab'.repeat(32);
  mutateCases(oracle.cases);
  return Buffer.from(`${JSON.stringify(oracle, null, 2)}\n`);
}

test('a relocked oracle with unchanged cases moves the pin to its sha256 and renders the artifact against it', () => {
  const oracle = relockedOracle();
  const { spec, artifact } = rebaselineSchema2({ spec: SPEC, oracle });
  // Oracle: the pin is the plain sha256 of the relocked oracle file, as checkOracleUnchanged requires.
  assert.equal(pinIn(spec), sha256(oracle));
  assert.equal(JSON.parse(artifact).retainedOracle.sha256, sha256(oracle));
  assert.equal(spec.replace(pinIn(spec), pinIn(SPEC)), SPEC, 'only the pin changes');
});

test('a second rebaseline over its own output changes nothing', () => {
  const oracle = relockedOracle();
  const first = rebaselineSchema2({ spec: SPEC, oracle });
  assert.deepEqual(rebaselineSchema2({ spec: first.spec, oracle }), first);
});

test('a relock that moves any retained case is refused, never re-pinned', () => {
  const moved = relockedOracle((cases) => { cases[0] = { ...cases[0], id: `${cases[0].id}-moved` }; });
  assert.throws(() => rebaselineSchema2({ spec: SPEC, oracle: moved }), /retained schema-1 cases changed/);
  const dropped = relockedOracle((cases) => { cases.pop(); });
  assert.throws(() => rebaselineSchema2({ spec: SPEC, oracle: dropped }), /retained schema-1 cases changed/);
});

test('against the committed oracle the rebaseline reproduces the committed spec, artifact and sidecar', () => {
  // Oracle: the checked-in files, written by generate.mts --write and reviewed.
  const base = path.join(ROOT, 'contracts/jedit/acceptance/replace-range-schema-2/replace-range-schema-2.fixtures');
  assert.deepEqual(rebaselineSchema2({ spec: SPEC, oracle: ORACLE }), {
    spec: SPEC, artifact: readFileSync(`${base}.json`, 'utf8'), sidecar: readFileSync(`${base}.sha256`, 'utf8') });
});
