// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
import { strict as assert } from 'node:assert';
import test from 'node:test';
import { exactObservation } from './judge.mjs';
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
}

function registerAdditionalEvidenceTests(artifact, unmetReasons) {
  for (const entry of artifact.additions.filter((item) => item.expected.posture === 'committed')) {
    test(`${entry.id} accepts additional Rewrite and Diff evidence without a retained oracle`, () => {
      const { basisHeadId, bufferId, startByte, endByte, replacementHex } = entry.invocation;
      const span = {
        basisHeadId, nextHeadId: entry.expected.headAfter.id, startByte, endByte,
        insertedByteLength: String(replacementHex.length / 2),
      };
      const enriched = {
        ...exactObservation(entry),
        rewrite: { bufferId, ...span },
        diff: { rewriteRowId: entry.id, ...span, deletedByteLength: String(BigInt(endByte) - BigInt(startByte)) },
      };
      assert.deepEqual(unmetReasons(entry, enriched), []);
    });
  }
}
