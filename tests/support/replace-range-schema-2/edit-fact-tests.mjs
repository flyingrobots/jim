// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { exactObservation } from './judge.mjs';
import { checkOutcomeBindings } from './validate-artifact.mjs';
import { checkCommitted } from './validate-committed.mjs';

export function registerEditFactTests(artifact, oracle, unmetReasons) {
  for (const entry of artifact.rows.filter((item) => item.expected.posture === 'committed')) {
    for (const fact of ['rewrite', 'diff']) {
      test(`${entry.id} requires ${fact} even with exact text and effects`, () => {
        const observation = exactObservation(entry);
        delete observation[fact];
        assert.ok(unmetReasons(entry, observation).some((reason) => reason.includes(fact)));
      });

      test(`${entry.id} validates each ${fact} field independently`, () => {
        const expected = entry.expected[fact];
        assert.ok(expected);
        for (const key of Object.keys(expected)) {
          const damaged = structuredClone(entry);
          damaged.expected[fact][key] = 'wrong';
          assert.throws(() => checkCommitted({ rows: [damaged], additions: [] }, oracle), /committed/);
          const observation = exactObservation(entry);
          observation[fact] = damaged.expected[fact];
          assert.ok(unmetReasons(entry, observation).some((reason) => reason.includes(fact)));
        }
      });
    }
  }

  registerAdditionalEvidenceTests(artifact, unmetReasons);
  registerObstructionTests(artifact, oracle, unmetReasons);
}

function registerAdditionalEvidenceTests(artifact, unmetReasons) {
  for (const entry of artifact.additions.filter((item) => item.expected.posture === 'committed')) {
    test(`${entry.id} accepts additional Rewrite and Diff evidence without a retained oracle`, () => {
      const enriched = { ...exactObservation(entry), ...transitionFacts(entry, entry.expected.headAfter.id) };
      assert.deepEqual(unmetReasons(entry, enriched), []);
    });
  }
}

function transitionFacts(entry, nextHeadId) {
  const { basisHeadId, bufferId, startByte, endByte, replacementHex } = entry.invocation;
  const span = { basisHeadId, nextHeadId, startByte, endByte, insertedByteLength: String(replacementHex.length / 2) };
  return {
    rewrite: { bufferId, ...span },
    diff: { rewriteRowId: entry.id, ...span, deletedByteLength: String(BigInt(endByte) - BigInt(startByte)) },
  };
}

function registerObstructionTests(artifact, oracle, unmetReasons) {
  // An obstruction has no next head. Claim a real head on the rejected invocation's own span.
  const nextHeadId = artifact.rows.find((entry) => entry.id === 'unicode-replacement').expected.headAfter.id;
  const find = (source, id) => [...source.rows, ...source.additions].find((entry) => entry.id === id);
  for (const id of ['rope-utf16-length-overflow', 'stale-basis', 'equal-length-no-op-spans-interior-branches']) {
    const entry = find(artifact, id);
    const { rewrite, diff } = transitionFacts(entry, nextHeadId);
    for (const facts of [{ rewrite }, { diff }, { rewrite, diff }]) {
      const label = Object.keys(facts).join(' and ');
      test(`${id} rejects an obstructed observation with ${label}`, () => {
        const observation = { ...exactObservation(entry), ...facts };
        assert.notDeepEqual(unmetReasons(entry, observation), []);
      });
      test(`${id} rejects an obstructed expectation with ${label}`, () => {
        const copy = structuredClone(artifact);
        Object.assign(find(copy, id).expected, facts);
        assert.throws(() => checkOutcomeBindings(copy, oracle), /outcome-binding/);
      });
    }
  }
}
