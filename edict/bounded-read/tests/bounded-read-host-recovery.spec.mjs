// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Recovery and pending work: obstructed reads, a reopened session, recovered backlog and unknown ids.
// Jim's bounded read through Jim's product host (see README.md, "Through
// Jim's product host"): the Jim part of Ambyte witness W9. The low-U
// violation is the mutation run of flyingrobots/echo#1085 option 3
// (bounded-read-host-low-u.spec.mjs): it runs a scratch copy of Echo, never
// the main build, from low-u/mutation.sh.

import assert from "node:assert/strict";
import test from "node:test";

import {
  NODE_A,
  ALPHA,
  U,
  read,
  withHost,
  openSession,
  settle,
  FACTS,
} from "./bounded-read-host-support.mjs";

test("a durable admission refusal survives restart without another tick", async () => {
  await withHost(async ({ open }) => {
    const first = open();
    await openSession(first, "pending", FACTS);
    const [under] = await settle(first, "pending", [read(NODE_A, ALPHA, { budget: U - 1 })]);
    assert.equal(under.posture, "admission-obstructed");
    assert.equal(under.obstruction, "SemanticBudgetExceeded");
    assert.deepEqual((await first.tickBoundedRead({ sessionKey: "pending" })).results, []);
    await first.close();

    const second = open();
    await openSession(second, "pending", FACTS);
    const recovered = await second.boundedReadOutcome({ sessionKey: "pending", submissionId: under.submissionId });
    assert.deepEqual(recovered.results, [under]);
    assert.deepEqual((await second.tickBoundedRead({ sessionKey: "pending" })).results, []);
  });
});

test("64 durable refusals leave room for a fresh read after recovery without a lookup", async () => {
  await withHost(async ({ open }) => {
    const first = open();
    await openSession(first, "backlog", FACTS);
    const under = Array.from({ length: 64 }, (_, index) => read(NODE_A, ALPHA, { budget: index + 1 }));
    const submitted = await settle(first, "backlog", under);
    assert.equal(submitted.length, under.length);
    assert.ok(submitted.every((result) => result.posture === "admission-obstructed"));
    await first.close();

    const second = open();
    await openSession(second, "backlog", FACTS);
    const [fresh] = await settle(second, "backlog", [read(NODE_A, ALPHA)]);
    assert.equal(fresh.posture, "committed");
  });
});

test("an id the host never accepted is unknown-submission and never enters the pending set", async () => {
  await withHost(async ({ open }) => {
    const host = open();
    await openSession(host, "unknown", FACTS);
    for (let index = 0; index < 70; index += 1) {
      const answered = await host.boundedReadOutcome({
        sessionKey: "unknown",
        submissionId: index.toString(16).padStart(64, "0"),
      });
      assert.equal(answered.kind, "bounded-read-settled");
      assert.equal(answered.results[0].posture, "unknown-submission");
    }
    assert.deepEqual((await host.tickBoundedRead({ sessionKey: "unknown" })).results, []);
    const [ok] = await settle(host, "unknown", [read(NODE_A, ALPHA)]);
    assert.equal(ok.posture, "committed", "a fresh session is not filled by lookups");
    const again = await host.boundedReadOutcome({ sessionKey: "unknown", submissionId: ok.submissionId });
    assert.equal(again.results[0].posture, "committed", "terminal lookups stay available");
  });
});

