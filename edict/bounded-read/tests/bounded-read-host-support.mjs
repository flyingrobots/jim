// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Shared fixtures and helpers of the bounded-read host specs: the editor's
// boundary (the host process and the TypeScript adapter), the specification's
// vectors and the packages the chain compiled. See `bounded-read-host-cases.spec.mjs`.
// Environment, set by package-chain.mjs: JEDIT_BOUNDED_READ_PACKAGE,
// JEDIT_ECHO_HOST_BIN and JEDIT_BOUNDED_READ_DIST.

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { pathToFileURL } from "node:url";


export const { createEchoBoundedReadHostProcess } = await import(
  pathToFileURL(path.join(process.env.JEDIT_BOUNDED_READ_DIST, "adapters", "bounded-read-proof.js")).href
);

export const ECHO_PACKAGE_SHA256 = "a38f1b6694a577d71ce7ff89903a8a014fd8670ab2367bc1f75b93a4d72c0e84";
export const MARKER = "JEDIT_BOUNDED_READ_HOST_OK";

// Table 15: a = (01^32, 02^32, 03^32), a' = (01^32, 09^32, 03^32).
export const hexOf = (byte) => byte.repeat(32);
export const WARP = hexOf("01");
export const NODE_A = hexOf("02");
export const NODE_ABSENT = hexOf("09");
export const NODE_OUTSIDE = hexOf("0a");
export const DOCUMENT = hexOf("03");
export const OTHER = hexOf("04");
export const ALPHA = Buffer.from("alpha").toString("hex");

// Section 7.3 and Table 6b under ambyte-tariff/2: U = (5 + M) + 2 + 1.
export const M = 1_048_576;
export const U = 5 + M + 2 + 1;
assert.equal(U, 1_048_584);

export const VECTORS = Object.freeze({
  T1: "af572794ee2d1c1449a4e7f16b250908e31a34ec8e88c6eebbacf80c8220bbde",
  T2: "75ce83c8d7d8892c0cdbb0062a1a7a99c535ca4960592153d3bf8b1b4fd5c5f6",
  T3: "6332d4636c7ae7954d0598bbb285f3641cbda33b161432a12df08a05ec2c71ba",
  T4: "ac77d5da3aab10d74f877d7386342378" + "3283eb2a40be6198a556435329b84519",
  T5: "0179bf4a86cbf8c15323d641aa07dd43" + "d39a2071f85d0149cff38c78eeb9f5ca",
});

export const atom = (typeId, bytesHex) => ({ kind: "atom", typeId, bytesHex });
export const fact = (nodeId, attachment) => ({ warpId: WARP, nodeId, attachment });
export const node = (nodeId) => ({ warpId: WARP, nodeId });
export const read = (nodeId, expectedHex, extra = {}) => ({
  address: { warpId: WARP, nodeId, typeId: DOCUMENT },
  expectedHex,
  budget: U,
  aperture: [node(nodeId)],
  basis: "current",
  ...extra,
});

export async function packageBytes() {
  const bytes = await readFile(process.env.JEDIT_BOUNDED_READ_PACKAGE);
  assert.equal(createHash("sha256").update(bytes).digest("hex"), ECHO_PACKAGE_SHA256);
  return bytes;
}

/** The editor's boundary: the host process and its adapter, on a WAL directory. */
export function connect(walDirectory) {
  return createEchoBoundedReadHostProcess({
    binaryPath: process.env.JEDIT_ECHO_HOST_BIN,
    walDirectory,
  });
}

export async function withHost(body) {
  const wal = await mkdtemp(path.join(os.tmpdir(), "jedit-bounded-read-wal-"));
  const hosts = [];
  const open = () => {
    const host = connect(wal);
    hosts.push(host);
    return host;
  };
  try {
    return await body({ open, wal });
  } finally {
    await Promise.all(hosts.map((host) => host.close()));
    await rm(wal, { recursive: true, force: true });
  }
}

export async function openSession(host, sessionKey, facts, grant = {}) {
  const bytes = await packageBytes();
  const opened = await host.openBoundedRead({
    sessionKey,
    packageHex: bytes.toString("hex"),
    packageSha256: ECHO_PACKAGE_SHA256,
    facts,
    readAtoms: true,
    authorizedNodes: null,
    ...grant,
  });
  assert.equal(opened.kind, "bounded-read-opened", JSON.stringify(opened));
  return opened;
}

export async function settle(host, sessionKey, reads) {
  const settled = await host.submitBoundedReads({ sessionKey, reads });
  assert.equal(settled.kind, "bounded-read-settled", JSON.stringify(settled));
  assert.equal(settled.results.length, reads.length);
  return settled.results;
}

export async function single(facts, spec, grant) {
  return withHost(async ({ open }) => {
    const host = open();
    await openSession(host, "case", facts, grant);
    const [result] = await settle(host, "case", [spec]);
    return result;
  });
}

export function assertObservation(result, { digest, charge, outcome, reads }) {
  const observation = result.observation;
  assert.ok(observation, "an observation");
  assert.equal(observation.digest, digest, "the specification's vector");
  assert.equal(observation.charge, charge);
  assert.equal(createHash("sha256").update(Buffer.from(observation.canonicalHex, "hex")).digest("hex"), digest);
  assert.deepEqual(observation.outcome, outcome);
  assert.deepEqual(
    observation.reads,
    reads.map(([kind, nodeId]) => ({ kind, warpId: WARP, nodeId, typeId: DOCUMENT })),
  );
  assert.ok(charge <= U, "C <= U <= B");
}

export const emit = (name, result) => {
  const { digest, charge } = result.observation ?? { digest: "none", charge: result.violation?.charge ?? 0 };
  process.stdout.write(`${MARKER} ${name} posture=${result.posture} observation=${digest} charge=${charge}\n`);
};

export const FACTS = [fact(NODE_A, atom(DOCUMENT, ALPHA))];
export const openRequest = async (sessionKey, extra = {}) => ({
  sessionKey,
  packageHex: (await packageBytes()).toString("hex"),
  packageSha256: ECHO_PACKAGE_SHA256,
  facts: FACTS,
  readAtoms: true,
  authorizedNodes: null,
  ...extra,
});

/** The host binary with raw lines on its stdin: the wire contract without the adapter. */
export function rawHost(wal, lines) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.env.JEDIT_ECHO_HOST_BIN, [], {
      env: { ...process.env, JEDIT_ECHO_WAL_DIR: wal },
      stdio: ["pipe", "pipe", "inherit"],
    });
    let out = "";
    child.stdout.on("data", (chunk) => { out += chunk; });
    child.on("error", reject);
    child.on("close", () => resolve(out.split("\n").filter(Boolean).map((line) => JSON.parse(line))));
    for (const line of lines) child.stdin.write(`${line}\n`);
    child.stdin.end();
  });
}

export const BAD_READ = JSON.stringify({
  address: { warpId: WARP, nodeId: NODE_A, typeId: DOCUMENT }, expectedHex: "", budget: -1, aperture: [], basis: "current",
});

