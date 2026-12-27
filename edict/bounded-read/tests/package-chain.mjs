// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Builds Jim's authored bounded read with the pinned Ambyte compiler and the
// pinned Echo provider, and proves the package equals the one Echo retains as
// its bounded-read fixture, byte for byte.
//
//   EDICT_REPO=DIR ECHO_REPO=DIR node edict/bounded-read/tests/package-chain.mjs
//
// Invariant: every file the compiler reads is a file this chain has verified,
// by path identity, not by content equality. Echo inputs come from Git
// objects at the pinned commit, never from Echo's working tree. The application manifest the
// compiler receives (APPLICATION_MANIFEST) is the single root: every other
// input is derived from it and bound in application-inputs.mjs.
//
// The pins are the ReplaceRange toolchain lock's, so one relock moves both
// applications. Prints `JEDIT_BOUNDED_READ_PACKAGE_OK <sha256>`, then runs
// Jim's bounded read through Jim's product host on that package
// (tests/bounded-read-host-*.spec.mjs), which prints
// `JEDIT_BOUNDED_READ_HOST_OK` once per case.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { cp, mkdir, mkdtemp, readdir, readFile, realpath, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { decode } from "cbor-x";

import { buildCompiler } from "../../replace-range/tests/compiler.mjs";
import { canonicalArtifactDigest } from "../../replace-range/tests/verification-evidence.mjs";
import {
  APPLICATION_MANIFEST,
  bindApplicationInputs,
  LAWPACK_AUTHORING,
  OUTPUT_DIRECTORY,
  PROVIDER_DIRECTORY,
} from "./application-inputs.mjs";

const PACKAGE_DOMAIN = "echo.operation-package/v1";
const PROVIDER_PACKAGE = path.join("schemas", "edict-provider", "package", "v1");
export const PACKAGE_OK_MARKER = "JEDIT_BOUNDED_READ_PACKAGE_OK";
const PROVIDER_MANIFEST_MARKER = "JEDIT_BOUNDED_READ_PROVIDER_MANIFEST";
const HOST_MARKER = "JEDIT_BOUNDED_READ_HOST_OK";
const RUNTIME_TIMEOUT_MS = 1_800_000;
const SEMANTIC_BOUND_MARKER = "JEDIT_BOUNDED_READ_SEMANTIC_BOUND";

export function run(command, arguments_, options = {}) {
  const result = spawnSync(command, arguments_, {
    cwd: options.cwd,
    encoding: "utf8",
    input: options.input,
    env: { ...process.env, ...options.env },
    timeout: options.timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    throw new Error(`${command} exited with status ${result.status}`);
  }
  return result.stdout.trim();
}

/**
 * Environment for every git command the chain runs. GIT_NO_REPLACE_OBJECTS
 * stops a local `refs/replace/` entry from substituting a pinned object.
 * Not covered by a setting: grafts and alternates. Neither can change the
 * content of an object named by its hash (alternates only supply objects by
 * hash; grafts only rewrite parentage, and the chain reads one commit's tree).
 */
function gitEnvironment() {
  return { ...process.env, GIT_NO_REPLACE_OBJECTS: "1" };
}

function git(repository, ...arguments_) {
  return run("git", ["-C", repository, ...arguments_], { env: gitEnvironment() });
}

function sha256Hex(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

async function verifyGitCheckout(repository, expectedCommit, label) {
  assert.ok(repository, `${label} repository path is required`);
  assert.equal(
    await realpath(git(repository, "rev-parse", "--show-toplevel")),
    await realpath(repository),
    `${label} path must be the checkout root`,
  );
  assert.equal(git(repository, "rev-parse", "HEAD"), expectedCommit, `${label} commit mismatch`);
  assert.equal(
    git(repository, "status", "--porcelain=v1", "--untracked-files=all"),
    "",
    `${label} checkout must be clean`,
  );
}

/** Fails unless `commit` is a commit object in `repository`. */
function requireCommit(repository, commit) {
  assert.ok(repository, "Echo repository path is required");
  assert.equal(
    git(repository, "rev-parse", "--verify", "--quiet", `${commit}^{commit}`),
    commit,
    `Echo clone must contain the pinned commit ${commit}`,
  );
}

/** Writes `paths` as committed at `commit` into `destination`, from Git objects. */
function extractCommit(repository, commit, destination, paths) {
  const archive = spawnSync("git", ["-C", repository, "archive", "--format=tar", commit, "--", ...paths], {
    env: gitEnvironment(),
    maxBuffer: 512 * 1024 * 1024,
  });
  assert.equal(archive.status, 0, `git archive failed: ${archive.stderr}`);
  mkdirSync(destination, { recursive: true });
  const extract = spawnSync("tar", ["-x", "-C", destination], { input: archive.stdout });
  assert.equal(extract.status, 0, `tar failed: ${extract.stderr}`);
}

function compile(compiler, applicationRoot, settings) {
  run(compiler, [], {
    cwd: applicationRoot,
    input: `${JSON.stringify({
      schema: "edict.compiler.settings/v1",
      type: "compilerSettings",
      operation: "build",
      ...settings,
    })}\n`,
  });
}

/**
 * Binds every manifest-selected input by path identity, then requires the
 * manifest itself to be Echo's fixture manifest byte for byte, and refuses
 * symbolic links in the application directory.
 */
async function verifyApplicationManifest(applicationRoot, echoRepository, lock) {
  await bindApplicationInputs(applicationRoot, lock);
  const manifest = await readFile(path.join(applicationRoot, APPLICATION_MANIFEST));
  const echoManifest = await readFile(path.join(echoRepository, lock.application.echoFixture));
  assert.ok(manifest.equals(echoManifest), "application manifest differs from Echo's fixture manifest");
  await rejectSymlinks(applicationRoot);
}

async function rejectSymlinks(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name === ".build") {
      continue;
    }
    const entryPath = path.join(directory, entry.name);
    assert.equal(entry.isSymbolicLink(), false, `symbolic link is forbidden: ${entryPath}`);
    if (entry.isDirectory()) {
      await rejectSymlinks(entryPath);
    }
  }
}

/** The source must be Echo's retained fixture source, byte for byte. */
async function verifySource(applicationRoot, echoRepository, lock) {
  const source = await readFile(path.join(applicationRoot, lock.source.path));
  const echoSource = await readFile(path.join(echoRepository, lock.source.echoFixture));
  assert.equal(sha256Hex(source), lock.source.sha256, "authored source differs from the build lock");
  assert.ok(source.equals(echoSource), "authored source differs from Echo's fixture source");
}

/** Compares the built package with the lock and with Echo's retained bytes. */
async function verifyPackage(packageBytes, echoRepository, lock) {
  const expected = lock.executablePackage;
  assert.equal(packageBytes.length, expected.byteLength, "package length differs from Echo's fixture");
  assert.equal(sha256Hex(packageBytes), expected.rawSha256, "package SHA-256 differs from Echo's fixture");
  assert.equal(
    canonicalArtifactDigest(PACKAGE_DOMAIN, packageBytes).toString("hex"),
    expected.digest.slice("sha256:".length),
    "operation-package digest differs from Echo's fixture",
  );
  // The package itself carries the compiler's bound: the eleven-field package's
  // `semantic_bound`, U = (5 + 1048576) + 2 + 1 under `ambyte-tariff/2`.
  const carried = decode(packageBytes).semantic_bound;
  assert.deepEqual(
    { tariff: carried?.tariff, units: carried?.units },
    expected.semanticBound,
    "package semantic_bound differs from the build lock",
  );
  process.stdout.write(`${SEMANTIC_BOUND_MARKER} ${carried.tariff} ${carried.units}\n`);
  const retainedHex = await readFile(path.join(echoRepository, expected.echoRetainedHex), "utf8");
  assert.ok(
    packageBytes.equals(Buffer.from(retainedHex.trim(), "hex")),
    "package bytes differ from Echo's retained package",
  );
}

/**
 * Builds the application in a private tree: a fresh temporary directory per
 * invocation holding a copy of the application without `.build`. The chain
 * never deletes, reuses or follows anything under the checkout's `.build`,
 * so concurrent runs cannot disturb each other. It leaves no output in the
 * checkout: the result is the comparison with Echo's package. `use` receives
 * the package while the tree exists; the tree is removed afterwards.
 */
export async function withBoundedReadPackage({ applicationRoot, edictRepository, echoRepository }, use) {
  const toolchain = JSON.parse(await readFile(
    path.join(applicationRoot, "..", "replace-range", "edict.toolchain-lock.json"),
    "utf8",
  ));
  await verifyGitCheckout(edictRepository, toolchain.edict.commit, "Ambyte compiler");
  requireCommit(echoRepository, toolchain.echo.commit);
  await rejectSymlinks(applicationRoot);
  const privateRoot = await mkdtemp(path.join(os.tmpdir(), "jedit-bounded-read-build-")).catch((error) => {
    throw new Error(`cannot create the private build tree: ${error.message}`);
  });
  try {
    const application = path.join(privateRoot, "bounded-read");
    const checkoutBuild = path.join(applicationRoot, ".build");
    await cp(applicationRoot, application, { recursive: true, filter: (source) => source !== checkoutBuild });
    const lock = JSON.parse(await readFile(path.join(application, "edict.build-lock.json"), "utf8"));
    assert.equal(lock.schema, "jedit.edict-bounded-read-build-lock/v1");
    // Every Echo input, from Git objects at the pinned commit, never Echo's working tree.
    const echo = path.join(privateRoot, "echo");
    extractCommit(echoRepository, toolchain.echo.commit, echo, [
      PROVIDER_PACKAGE,
      lock.application.echoFixture,
      lock.source.echoFixture,
      lock.executablePackage.echoRetainedHex,
    ]);
    await verifyApplicationManifest(application, echo, lock);
    await verifySource(application, echo, lock);

    const compiler = buildCompiler(edictRepository, toolchain.rust.toolchain);
    // The compiler is built from its working tree; residual: an edit made and
    // reverted during the build is not seen. Checked again after the build.
    await verifyGitCheckout(edictRepository, toolchain.edict.commit, "Ambyte compiler");
    compile(compiler, application, { lawpack: LAWPACK_AUTHORING, checkOnly: true });
    const provider = path.join(application, PROVIDER_DIRECTORY);
    await mkdir(provider, { recursive: true });
    await cp(path.join(echo, PROVIDER_PACKAGE), provider, { recursive: true });
    const stagedManifest = await readFile(path.join(provider, "provider-manifest.echo.json"));
    process.stdout.write(`${PROVIDER_MANIFEST_MARKER} ${sha256Hex(stagedManifest)}\n`);
    compile(compiler, application, { application: APPLICATION_MANIFEST });

    const packagePath = path.join(application, OUTPUT_DIRECTORY, "executable-operation-package.cbor");
    await verifyPackage(await readFile(packagePath), echo, lock);
    return await use({
      buildRoot: path.join(application, ".build"),
      packagePath,
      sha256: lock.executablePackage.rawSha256,
      toolchain: toolchain.rust.toolchain,
    });
  } finally {
    await rm(privateRoot, { recursive: true, force: true });
  }
}

/**
 * Compiles the TypeScript adapter the editor uses into `<root>/dist`, in a tree
 * that resolves the checkout's packages, and returns that directory.
 */
export function buildAdapter(projectRoot, root) {
  const dist = path.join(root, "dist");
  symlinkSync(path.join(projectRoot, "node_modules"), path.join(root, "node_modules"), "dir");
  run(process.execPath, [
    path.join(projectRoot, "node_modules", "typescript", "bin", "tsc"),
    "-p", path.join(projectRoot, "tsconfig.json"), "--outDir", dist,
  ], { cwd: projectRoot });
  writeFileSync(path.join(dist, "package.json"), '{ "type": "module" }\n');
  return dist;
}

/** Every case the host spec reports, by the name in its `JEDIT_BOUNDED_READ_HOST_OK` line. */
const HOST_CASES = Object.freeze([
  "five_byte_read", "five_byte_read_reopened", "empty_read", "missing_slot", "wrong_type_atom",
  "wrong_type_non_atom", "too_large", "admits_at_b_equal_u", "refuses_at_b_below_u",
  "capability_violation", "stale_refused", "stale_peer_commits", "read_outside_aperture",
]);

/**
 * Runs Jim's bounded read through Jim's product host on the package this
 * build compiled: it builds the host binary (`native/jedit-echo-host`, with
 * its own Echo pin) and the TypeScript adapter the editor uses, then runs
 * the `bounded-read-host-*.spec.mjs` specs, which speak the host's JSON-lines protocol
 * through that adapter. Returns the spec's output once every case reported.
 * Without CARGO_TARGET_DIR it builds inside the private tree.
 */
export function runHostSpec({ applicationRoot, buildRoot, packagePath, toolchain }) {
  const projectRoot = path.resolve(applicationRoot, "..", "..");
  const privateRoot = path.resolve(buildRoot, "..", "..");
  const targetDirectory = process.env.CARGO_TARGET_DIR ?? path.join(buildRoot, "runtime-target");
  run("cargo", [
    `+${toolchain}`, "build", "--locked", "--manifest-path",
    path.join(projectRoot, "native", "jedit-echo-host", "Cargo.toml"), "--example", "bounded-read-proof",
  ], { cwd: projectRoot, timeout: RUNTIME_TIMEOUT_MS, env: { CARGO_TARGET_DIR: targetDirectory } });
  const dist = buildAdapter(projectRoot, privateRoot);
  // The session's pending bookkeeping, which the protocol cannot reach (a
  // read accepted but not ticked): the host crate's tests that need the package.
  run("cargo", [
    `+${toolchain}`, "test", "--locked", "--manifest-path",
    path.join(projectRoot, "native", "jedit-echo-host", "Cargo.toml"), "--lib", "--", "--ignored", "bounded_read", "--skip", "w9_low_u",
  ], {
    cwd: projectRoot,
    timeout: RUNTIME_TIMEOUT_MS,
    env: { CARGO_TARGET_DIR: targetDirectory, JEDIT_BOUNDED_READ_PACKAGE: packagePath },
  });
  const specs = ["cases", "bounds", "recovery"].map((name) => path.join(applicationRoot, "tests", `bounded-read-host-${name}.spec.mjs`));
  const output = run(process.execPath, ["--test", ...specs], {
    cwd: projectRoot,
    timeout: RUNTIME_TIMEOUT_MS,
    env: {
      // Under `node --test` this variable would make the nested run a child reporter.
      NODE_TEST_CONTEXT: undefined,
      JEDIT_BOUNDED_READ_PACKAGE: packagePath,
      JEDIT_BOUNDED_READ_DIST: dist,
      JEDIT_ECHO_HOST_BIN: path.join(targetDirectory, "debug", "examples", "bounded-read-proof"),
    },
  });
  for (const name of HOST_CASES) {
    assert.ok(output.includes(`${HOST_MARKER} ${name} `), `the host case ${name} did not run`);
  }
  return output;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const applicationRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  await withBoundedReadPackage({
    applicationRoot,
    edictRepository: process.env.EDICT_REPO,
    echoRepository: process.env.ECHO_REPO,
  }, async (built) => {
    process.stdout.write(`${PACKAGE_OK_MARKER} ${built.sha256}\n`);
    process.stdout.write(runHostSpec({ applicationRoot, ...built }));
  });
}
