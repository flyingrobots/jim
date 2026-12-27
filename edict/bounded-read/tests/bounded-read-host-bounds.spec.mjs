// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Admission and bounds: whole-batch validation, the 64-read window, session keys, host ceilings, the wire contract and the adapter's resilience.
// Jim's bounded read through Jim's product host (see README.md, "Through
// Jim's product host"): the Jim part of Ambyte witness W9. The low-U
// violation is the mutation run of flyingrobots/echo#1085 option 3
// (bounded-read-host-low-u.spec.mjs): it runs a scratch copy of Echo, never
// the main build, from low-u/mutation.sh.

import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  NODE_A,
  DOCUMENT,
  ALPHA,
  U,
  atom,
  fact,
  node,
  read,
  withHost,
  openSession,
  settle,
  FACTS,
  openRequest,
  rawHost,
  BAD_READ,
  createEchoBoundedReadHostProcess,
} from "./bounded-read-host-support.mjs";

test("a batch with one malformed read writes nothing: no hidden read can be ticked later", async () => {
  await withHost(async ({ open }) => {
    const host = open();
    await openSession(host, "batch", FACTS);
    const refused = await host.submitBoundedReads({
      sessionKey: "batch",
      reads: [read(NODE_A, ALPHA), read(NODE_A, "zz", { budget: U + 1 })],
    });
    assert.equal(refused.kind, "obstructed");
    assert.equal(refused.code, "invalid-request");
    // Nothing is pending and a tick commits nothing.
    const ticked = await host.tickBoundedRead({ sessionKey: "batch" });
    assert.deepEqual(ticked, { kind: "bounded-read-settled", results: [] });
    // A read on the opening basis is not stale, so the first read was never written.
    const [probe] = await settle(host, "batch", [read(NODE_A, ALPHA, { basis: "opening", budget: U + 2 })]);
    assert.equal(probe.posture, "committed");
  });
});

test("a request beyond Echo's 64-read admission window is refused whole; 64 distinct reads settle together in one tick", async () => {
  await withHost(async ({ open }) => {
    const host = open();
    await openSession(host, "window", FACTS);
    const reads = (count) => Array.from({ length: count }, (_, index) => read(NODE_A, ALPHA, { budget: U + index }));
    const refused = await host.submitBoundedReads({ sessionKey: "window", reads: reads(65) });
    assert.equal(refused.kind, "obstructed");
    assert.equal(refused.code, "invalid-request");
    const results = await settle(host, "window", reads(64));
    assert.equal(results.filter((result) => result.posture === "unsettled").length, 0);
    assert.equal(results.filter((result) => result.posture === "committed").length, 64, "reads commit together in one tick");
  });
});

test("a bad session key is a correlated invalid-request before any WAL is opened, and the adapter keeps working", async () => {
  await withHost(async ({ open, wal }) => {
    const host = open();
    for (const sessionKey of ["", "has space", "slash/key", "x".repeat(65), "ünï"]) {
      const refused = await host.openBoundedRead(await openRequest(sessionKey));
      assert.equal(refused.kind, "obstructed", sessionKey);
      assert.equal(refused.code, "invalid-request", sessionKey);
    }
    const files = await readdir(wal).catch(() => []);
    assert.ok(!files.includes("bounded-read"), "no session WAL was opened");
    await openSession(host, "Good_key-1.0", FACTS);
  });
});

test("session, fact and package bounds are host ceilings, and close frees a session", async () => {
  await withHost(async ({ open }) => {
    const host = open();
    for (let index = 0; index < 8; index += 1) {
      await openSession(host, `s${index}`, FACTS);
    }
    const ninth = await host.openBoundedRead(await openRequest("s8"));
    assert.equal(ninth.kind, "obstructed");
    assert.equal(ninth.code, "invalid-request");
    const closed = await host.closeBoundedRead({ sessionKey: "s0" });
    assert.deepEqual(closed, { kind: "bounded-read-closed", sessionKey: "s0" });
    await openSession(host, "s8", FACTS);
    const manyFacts = Array.from({ length: 65 }, (_, index) => fact(index.toString(16).padStart(64, "0"), { kind: "absent" }));
    assert.equal((await host.openBoundedRead(await openRequest("many", { facts: manyFacts }))).code, "invalid-request");
    const bigPackage = await host.openBoundedRead(await openRequest("big", { packageHex: "00".repeat(65_537) }));
    assert.equal(bigPackage.code, "invalid-request");
  });
});

test("a frame over the host's limit is refused with a correlated answer and the host keeps serving", async () => {
  await withHost(async ({ open }) => {
    const host = open();
    const huge = [fact(NODE_A, atom(DOCUMENT, "61".repeat(5_000_000)))];
    const refused = await host.openBoundedRead(await openRequest("huge", { facts: huge }));
    assert.equal(refused.kind, "obstructed");
    assert.equal(refused.code, "frame-too-large");
    await openSession(host, "after", FACTS);
  });
});

test("the adapter never wedges on a response that breaks its schema", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "jedit-fake-host-"));
  try {
    const fake = path.join(directory, "fake-host.mjs");
    await writeFile(fake, `#!/usr/bin/env node
import { createInterface } from "node:readline";
let seen = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const { requestId } = JSON.parse(line);
  seen += 1;
  const bad = { kind: "bounded-read-opened", requestId, sessionKey: "", packageId: "not-a-hash" };
  const good = { kind: "obstructed", requestId, code: "invalid-request", message: "fine" };
  process.stdout.write(JSON.stringify(seen === 1 ? bad : good) + "\\n");
}
`, { mode: 0o755 });
    const host = createEchoBoundedReadHostProcess({ binaryPath: fake, walDirectory: directory });
    try {
      const first = await host.openBoundedRead(await openRequest("a"));
      assert.equal(first.kind, "obstructed");
      assert.equal(first.code, "echo-host-protocol-obstructed");
      const second = await host.openBoundedRead(await openRequest("b"));
      assert.equal(second.code, "invalid-request", "the next request is still served");
    } finally {
      await host.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("the wire contract: requestId is the first field, exactly as `{\"requestId\":N,`;"
  + " anything else is refused, and a payload the host cannot decode keeps its id", async () => {
  await withHost(async ({ wal }) => {
    const tick = (id) => `{"requestId":${id},"kind":"bounded-read-tick","sessionKey":"k"}`;
    const pad = "x".repeat(9_000_000);
    const responses = await rawHost(wal, [
      `{"requestId":7,"kind":"bounded-read-submit","sessionKey":"k","reads":[${BAD_READ}]}`,
      '{"kind":"bounded-read-tick","requestId":8,"sessionKey":"k"}',
      '{"requestId" : 9,"kind":"bounded-read-tick","sessionKey":"k"}',
      `{"requestId":42,"kind":"bounded-read-tick","sessionKey":"k","pad":"${pad}"}`,
      `{"requestId" : 43,"kind":"bounded-read-tick","sessionKey":"k","pad":"${pad}"}`,
      `{"kind":"bounded-read-tick","pad":"${pad}","requestId":44}`,
      tick(10),
    ]);
    const brief = responses.map(({ requestId, kind, code }) => [requestId, kind, code]);
    assert.deepEqual(brief, [
      [7, "obstructed", "invalid-protocol-request"],
      [0, "obstructed", "invalid-protocol-request"],
      [0, "obstructed", "invalid-protocol-request"],
      [42, "obstructed", "frame-too-large"],
      [0, "obstructed", "frame-too-large"],
      [0, "obstructed", "frame-too-large"],
      [10, "obstructed", "invalid-request"],
    ]);
  });
});

test("the adapter refuses a semantic budget that is not a non-negative safe integer, and keeps working", async () => {
  await withHost(async ({ open }) => {
    const host = open();
    await openSession(host, "budget", FACTS);
    for (const budget of [-1, 1.5, 2 ** 53, Number.NaN, Number.POSITIVE_INFINITY]) {
      const refused = await host.submitBoundedReads({ sessionKey: "budget", reads: [read(NODE_A, ALPHA, { budget })] });
      assert.equal(refused.kind, "obstructed", String(budget));
      assert.equal(refused.code, "invalid-request", String(budget));
    }
    const [ok] = await settle(host, "budget", [read(NODE_A, ALPHA)]);
    assert.equal(ok.posture, "committed");
  });
});

test("an uncorrelated error response fails one request, not the adapter", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "jedit-fake-host-"));
  try {
    const fake = path.join(directory, "fake-host.mjs");
    await writeFile(fake, `#!/usr/bin/env node
import { createInterface } from "node:readline";
let seen = 0;
for await (const line of createInterface({ input: process.stdin })) {
  const { requestId } = JSON.parse(line);
  seen += 1;
  const uncorrelated = { kind: "obstructed", requestId: 0, code: "invalid-protocol-request", message: "m" };
  const good = { kind: "obstructed", requestId, code: "invalid-request", message: "fine" };
  process.stdout.write(JSON.stringify(seen === 1 ? uncorrelated : good) + "\\n");
}
`, { mode: 0o755 });
    const host = createEchoBoundedReadHostProcess({ binaryPath: fake, walDirectory: directory });
    try {
      const first = await host.tickBoundedRead({ sessionKey: "a" });
      assert.equal(first.code, "invalid-protocol-request");
      const second = await host.tickBoundedRead({ sessionKey: "a" });
      assert.equal(second.code, "invalid-request", "the next request is still served");
    } finally {
      await host.close();
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

