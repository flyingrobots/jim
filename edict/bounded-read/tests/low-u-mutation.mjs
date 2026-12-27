// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// MUTATION RUN, not conformance (flyingrobots/echo#1085, option 3): W9's
// low-U violation through Jim's product host. Run by ../low-u/mutation.sh,
// which has made W9_LOW_U_SCRATCH hold a copy of Echo at Jim's pinned commit
// with Echo's patch applied (the guard's price leaves the shared bound
// calculation, so U' = M + 7).
//
//   EDICT_REPO=DIR ECHO_REPO=DIR W9_LOW_U_SCRATCH=DIR node low-u-mutation.mjs
//
// 1. Builds the application from Jim's own source with the pinned compiler
//    and provider, through the same chain as the ordinary run (the package
//    must equal Echo's retained package: the mutation never reaches it).
// 2. Builds the package rewriter against the mutated Echo, which asks the
//    mutated calculation for the bound of that package's own intent and
//    produces the consistent low-bound package (low-u/package/src/main.rs).
//    Requires the calculated bound to be M + 7: otherwise the mutation did not
//    take effect and the run is RED.
// 3. Builds Jim's host (and runs its session-level check of what the violation retained) against the mutated Echo, in the scratch target
//    directory, and runs bounded-read-host-low-u.spec.mjs through the adapter
//    the editor uses.
//
// Nothing here writes to the checkout, and the ordinary build never sees the
// mutated Echo.

import assert from "node:assert/strict";
import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { parseCalculatedBound, CALCULATED_MARKER } from "./low-u-marker.mjs";
import { buildAdapter, run, withBoundedReadPackage } from "./package-chain.mjs";

const LOW_U_SCHEMA = "jedit.w9-low-u-mutation-lock/v1";
const RED_MARKER = "W9-LOW-U-RED";
const RUNTIME_MARKER = "W9_LOW_U_RUNTIME_OK";
const OK_MARKER = "JEDIT_W9_LOW_U_MUTATION_OK";
const ECHO_GIT = "https://github.com/flyingrobots/echo";
// Specification: M, and U = (5 + M) + 2 + 1 under ambyte-tariff/2.
const M = 1_048_576;
const UNMUTATED_BOUND = M + 8;
const MUTATED_BOUND = M + 7;
const RUNTIME_TIMEOUT_MS = 1_800_000;
// Crates Jim's host and rewriter take from Echo, replaced by the scratch copy.
const PATCHED_CRATES = [
  "warp-core", "echo-edict-canonical", "echo-edict-semantic-bound", "echo-registry-api", "echo-wasm-abi",
];

const here = path.dirname(fileURLToPath(import.meta.url));
const applicationRoot = path.resolve(here, "..");
const projectRoot = path.resolve(applicationRoot, "..", "..");
const lowU = path.join(applicationRoot, "low-u");

/** Copies a crate without build output and points its Echo dependencies at the scratch Echo. */
async function stageCrate(source, destination, scratchEcho) {
  await cp(source, destination, { recursive: true, filter: (file) => path.basename(file) !== "target" });
  await mkdir(path.join(destination, ".cargo"), { recursive: true });
  const entries = PATCHED_CRATES.map((name) => `${name} = { path = "${path.join(scratchEcho, "crates", name)}" }`);
  await writeFile(
    path.join(destination, ".cargo", "config.toml"),
    `[patch."${ECHO_GIT}"]\n${entries.join("\n")}\n`,
  );
}

/** Both crates must pin the Echo commit the lock records, which is the toolchain lock's. */
async function requirePins(lock, toolchain) {
  assert.equal(lock.schema, LOW_U_SCHEMA);
  assert.equal(lock.echo.commit, toolchain.echo.commit, "the mutation lock names Jim's pinned Echo commit");
  for (const manifest of [
    path.join(projectRoot, "native", "jedit-echo-host", "Cargo.toml"),
    path.join(lowU, "package", "Cargo.toml"),
  ]) {
    const revisions = [...(await readFile(manifest, "utf8")).matchAll(/rev = "([0-9a-f]+)"/gu)].map((match) => match[1]);
    assert.ok(revisions.length > 0, `${manifest} pins Echo`);
    assert.ok(revisions.every((revision) => revision === lock.echo.commit), `${manifest} pins the locked Echo commit`);
  }
}

function fail(message) {
  process.stdout.write(`${RED_MARKER} ${message}\n`);
  process.exitCode = 1;
}

const scratch = process.env.W9_LOW_U_SCRATCH;
assert.ok(scratch, "W9_LOW_U_SCRATCH is required: run low-u/mutation.sh");
const scratchEcho = path.join(scratch, "echo");
const target = process.env.CARGO_TARGET_DIR;
assert.ok(target?.startsWith(scratch), "the mutation run builds in its own scratch target directory");
const lock = JSON.parse(await readFile(path.join(lowU, "mutation.lock.json"), "utf8"));
const toolchain = JSON.parse(await readFile(path.join(applicationRoot, "..", "replace-range", "edict.toolchain-lock.json"), "utf8"));
await requirePins(lock, toolchain);
assert.deepEqual(lock.oracle, { violation: "ChargeExceedsBound", charge: M + 8, bound: MUTATED_BOUND });

const host = path.join(scratch, "native", "jedit-echo-host");
const rewriter = path.join(scratch, "rewriter");
// Retain the relative layout used by the host’s compile-time package imports.
const packages = path.join("edict", "jim", "packages");
await cp(path.join(projectRoot, packages), path.join(scratch, packages), { recursive: true });
await stageCrate(path.join(projectRoot, "native", "jedit-echo-host"), host, scratchEcho);
await stageCrate(path.join(lowU, "package"), rewriter, scratchEcho);

await withBoundedReadPackage({
  applicationRoot,
  edictRepository: process.env.EDICT_REPO,
  echoRepository: process.env.ECHO_REPO,
}, async (built) => {
  const cargo = (arguments_, options = {}) => run("cargo", [`+${built.toolchain}`, ...arguments_], {
    timeout: RUNTIME_TIMEOUT_MS,
    ...options,
    env: { CARGO_TARGET_DIR: target, ...options.env },
  });
  const lowPackage = path.join(scratch, "low-u-package.cbor");
  const output = cargo(
    ["run", "--quiet", "--manifest-path", path.join(rewriter, "Cargo.toml"), "--", built.packagePath, lowPackage],
    { cwd: rewriter },
  );
  const calculated = parseCalculatedBound(output);
  process.stdout.write(`${CALCULATED_MARKER} ${calculated}\n`);
  const unchanged = (await readFile(lowPackage)).equals(await readFile(built.packagePath));
  if (calculated === UNMUTATED_BOUND) {
    // The guard's price is intact: the only outcome calibration accepts. The
    // rewriter must then return the compiled package byte for byte.
    assert.ok(unchanged, "with the guard priced the rewriter must return the package unchanged");
    fail(`calculated=${calculated} unchanged=${unchanged}: mutation mode, but the calculated bound is the unmutated U = M + 8, not M + 7 = ${MUTATED_BOUND}: the guard's price is intact`);
    return;
  }
  assert.equal(calculated, MUTATED_BOUND, `the calculated bound is neither U = ${UNMUTATED_BOUND} nor M + 7`);
  assert.ok(!unchanged, "the mutated bound must change the package");
  cargo(["build", "--manifest-path", path.join(host, "Cargo.toml"), "--example", "bounded-read-proof"], { cwd: host });
  // The runtime effect, through the host crate's own session: after the
  // violation the parent and frontier are unchanged, no observation or commit
  // was retained, and a lookup of the submission returns the violation again.
  const runtime = cargo(
    ["test", "--manifest-path", path.join(host, "Cargo.toml"), "--lib", "--", "--ignored", "--exact", "bounded_read::tests::w9_low_u_violation_retains_nothing", "--nocapture"],
    { cwd: host, env: { JEDIT_W9_LOW_U_PACKAGE: lowPackage } },
  );
  assert.ok(runtime.includes(RUNTIME_MARKER) && /test result: ok\. 1 passed/u.test(runtime), "the runtime check did not run");
  const adapterRoot = path.join(scratch, "adapter");
  await mkdir(adapterRoot);
  const dist = buildAdapter(projectRoot, adapterRoot);
  const spec = path.join(applicationRoot, "tests", "bounded-read-host-low-u.spec.mjs");
  const result = run(process.execPath, ["--test", spec], {
    cwd: projectRoot,
    timeout: RUNTIME_TIMEOUT_MS,
    env: {
      // Under `node --test` this variable would make the nested run a child reporter.
      NODE_TEST_CONTEXT: undefined,
      JEDIT_W9_LOW_U_PACKAGE: lowPackage,
      JEDIT_W9_LOW_U_BOUND: String(calculated),
      JEDIT_BOUNDED_READ_DIST: dist,
      JEDIT_ECHO_HOST_BIN: path.join(target, "debug", "examples", "bounded-read-proof"),
    },
  });
  const expected = `${OK_MARKER} posture=violated violation=charge-exceeds-bound charge=${M + 8} bound=${MUTATED_BOUND}`;
  assert.ok(result.includes(expected), `the host did not publish ${expected}`);
  process.stdout.write(`${expected}\n`);
  process.stdout.write("W9 low-U mutation run: ChargeExceedsBound published by Jim's host through tick_once (mutation evidence, not conformance)\n");
});
