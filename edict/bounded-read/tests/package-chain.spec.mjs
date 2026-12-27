// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Runs the bounded-read package chain on disposable copies of the application,
// so adversarial edits never touch the checkout.

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { access, cp, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { base as test, proofPart } from "../../replace-range/tests/proof-part.mts";
import { fileURLToPath } from "node:url";

import { buildCompiler } from "../../replace-range/tests/compiler.mjs";

const testsDirectory = path.dirname(fileURLToPath(import.meta.url));
const applicationRoot = path.resolve(testsDirectory, "..");
const projectRoot = path.resolve(applicationRoot, "../..");
const CHAIN_TIMEOUT_MS = 600_000;
const SHARED_FILES = Object.freeze([
  "edict/replace-range/edict.toolchain-lock.json",
  "edict/replace-range/tests/compiler.mjs",
  "edict/replace-range/tests/verification-evidence.mjs",
]);

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "jedit-bounded-read-"));
  const application = path.join(root, "edict", "bounded-read");
  await cp(applicationRoot, application, {
    recursive: true,
    filter: (source) => source !== path.join(applicationRoot, ".build"),
  });
  for (const relative of SHARED_FILES) {
    await mkdir(path.dirname(path.join(root, relative)), { recursive: true });
    await cp(path.join(projectRoot, relative), path.join(root, relative));
  }
  // The host binary, its TypeScript adapter and the packages they resolve.
  for (const [name, type] of [["node_modules", "dir"], ["native", "dir"], ["src", "dir"], ["tsconfig.json", "file"], ["package.json", "file"]]) {
    await symlink(path.join(projectRoot, name), path.join(root, name), type);
  }
  return { root, application, dispose: () => rm(root, { recursive: true, force: true }) };
}

/**
 * Git variables that change which objects or settings a chain run sees. A
 * fixture must not inherit them from the ambient shell or CI.
 */
const AMBIENT_GIT = [
  "GIT_NO_REPLACE_OBJECTS", "GIT_REPLACE_REF_BASE", "GIT_DIR", "GIT_WORK_TREE", "GIT_OBJECT_DIRECTORY",
  "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_CONFIG_COUNT", "GIT_CONFIG_PARAMETERS",
];

function cleanEnvironment(extra = {}) {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: os.devNull, GIT_CONFIG_SYSTEM: os.devNull, GIT_CONFIG_NOSYSTEM: "1", ...extra };
  for (const name of AMBIENT_GIT) {
    delete env[name];
  }
  return env;
}

/**
 * Copy the provider package from the pinned commit's objects, never from the
 * source worktree: the documented fixture dependency is the object set only.
 */
async function extractProviderPackage(subject, destination) {
  const toolchain = JSON.parse(await readFile(path.join(subject.root, SHARED_FILES[0]), "utf8"));
  const archive = spawnSync(
    "git",
    ["-C", process.env.ECHO_REPO, "archive", "--format=tar", toolchain.echo.commit, "--", "schemas/edict-provider/package/v1"],
    { env: cleanEnvironment({ GIT_NO_REPLACE_OBJECTS: "1" }), maxBuffer: 1 << 26 },
  );
  assert.equal(archive.status, 0, `git archive failed: ${archive.stderr}`);
  await mkdir(destination, { recursive: true });
  const untar = spawnSync("tar", ["-x", "--strip-components=4", "-C", destination], { input: archive.stdout });
  assert.equal(untar.status, 0, `tar failed: ${untar.stderr}`);
}

function runChain(application, env = {}) {
  assert.ok(process.env.EDICT_REPO, "EDICT_REPO must name the pinned compiler checkout");
  assert.ok(process.env.ECHO_REPO, "ECHO_REPO must name the pinned Echo checkout");
  const result = spawnSync(process.execPath, [path.join(application, "tests", "package-chain.mjs")], {
    encoding: "utf8",
    env: cleanEnvironment(env),
    timeout: CHAIN_TIMEOUT_MS,
  });
  assert.equal(result.error, undefined, result.error?.message);
  return result;
}

async function flipOneByte(filePath, from, to) {
  const text = await readFile(filePath, "utf8");
  assert.ok(text.includes(from), `${filePath} must contain ${from}`);
  await writeFile(filePath, text.replace(from, to));
}

test("restored source builds to Echo's retained bounded-read package", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const result = runChain(subject.application);
    assert.equal(result.status, 0, result.stderr);
    // Echo's MANIFEST.json package.sha256 for its bounded-read fixture.
    assert.match(
      result.stdout,
      /^JEDIT_BOUNDED_READ_PACKAGE_OK a38f1b6694a577d71ce7ff89903a8a014fd8670ab2367bc1f75b93a4d72c0e84$/m,
    );
    // Jim's bounded read ran through Jim's product host and Echo's tick_once:
    // the observation digests are the specification's vectors (Table 15).
    for (const line of [
      "five_byte_read posture=committed observation=af572794ee2d1c1449a4e7f16b250908e31a34ec8e88c6eebbacf80c8220bbde charge=13",
      "five_byte_read_reopened posture=committed observation=af572794ee2d1c1449a4e7f16b250908e31a34ec8e88c6eebbacf80c8220bbde charge=13",
      "empty_read posture=committed observation=75ce83c8d7d8892c0cdbb0062a1a7a99c535ca4960592153d3bf8b1b4fd5c5f6 charge=8",
      "missing_slot posture=failed observation=6332d4636c7ae7954d0598bbb285f3641cbda33b161432a12df08a05ec2c71ba charge=5",
      "wrong_type_atom posture=failed observation=ac77d5da3aab10d74f877d73863423783283eb2a40be6198a556435329b84519 charge=5",
      "too_large posture=failed observation=0179bf4a86cbf8c15323d641aa07dd43d39a2071f85d0149cff38c78eeb9f5ca charge=5",
      "refuses_at_b_below_u posture=admission-obstructed",
      "capability_violation posture=violated observation=none charge=0",
      "stale_refused posture=refused-stale",
      "read_outside_aperture posture=read-outside-aperture",
    ]) {
      assert.ok(result.stdout.includes(`JEDIT_BOUNDED_READ_HOST_OK ${line}`), line);
    }
  } finally {
    await subject.dispose();
  }
});

proofPart("second")("the compiled package carries the compiler's semantic bound", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const result = runChain(subject.application);
    assert.equal(result.status, 0, result.stderr);
    // U = (5 + 1048576) + 2 + 1 under ambyte-tariff/2 (ruling C008 Table 54).
    assert.match(result.stdout, /^JEDIT_BOUNDED_READ_SEMANTIC_BOUND ambyte-tariff\/2 1048584$/m);
  } finally {
    await subject.dispose();
  }
});

test("a one-byte change to the source fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    await flipOneByte(path.join(subject.application, "src", "ReplaceRange.edict"), "return actual;", "return actual ;");
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /authored source differs/);
  } finally {
    await subject.dispose();
  }
});

test("a one-byte change to the lawpack configuration fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    await flipOneByte(path.join(subject.application, "edict.lawpack.json"), "\"maxReads\": 64", "\"maxReads\": 63");
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /LawpackOutputDrift/);
  } finally {
    await subject.dispose();
  }
});

test("a manifest redirected to an identical copy of the source fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const source = path.join(subject.application, "src", "ReplaceRange.edict");
    await cp(source, path.join(subject.application, "src", "Copy.edict"));
    await flipOneByte(path.join(subject.application, "edict.application.json"), "src/ReplaceRange.edict", "src/Copy.edict");
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /manifest sources must be /);
  } finally {
    await subject.dispose();
  }
});

test("the restored source is the historical file Jim authored", async () => {
  // `git rev-parse ac2c93d:edict/replace-range-probes/buffer-decoder/control/src/ReplaceRange.edict`,
  // the file deleted in 9ee2435 (unchanged in between).
  const bytes = await readFile(path.join(applicationRoot, "src", "ReplaceRange.edict"));
  const blob = createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
  assert.equal(blob, "1031dfc9a975505723006992b0a4f89e2fc647f4");
});

test("a manifest redirected to an identical copy of the provider fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    await extractProviderPackage(subject, path.join(subject.application, "provider-copy"));
    await flipOneByte(path.join(subject.application, "edict.application.json"), ".build/echo-provider", "provider-copy");
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /manifest target\.providerPackage must be /);
  } finally {
    await subject.dispose();
  }
});

async function copyWithin(application, from, to) {
  await mkdir(path.dirname(path.join(application, to)), { recursive: true });
  await cp(path.join(application, from), path.join(application, to), { recursive: true });
}

async function editJson(filePath, edit) {
  const value = JSON.parse(await readFile(filePath, "utf8"));
  edit(value);
  await writeFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

const MANIFEST_REDIRECTS = [
  ["lawpacks[0].manifest", "vendor/atom-read/manifest.cbor", (m, to) => { m.lawpacks[0].manifest = to; }],
  ["lawpacks[0].exports", "vendor/atom-read/exports.cbor", (m, to) => { m.lawpacks[0].exports = to; }],
  ["lawpacks[0].adapter", "vendor/atom-read/adapter.cbor", (m, to) => { m.lawpacks[0].adapter = to; }],
  [
    "lawpacks[0].targetConfiguration",
    "vendor/atom-read/echo-operation-configuration.cbor",
    (m, to) => { m.lawpacks[0].targetConfiguration = to; },
  ],
];

for (const [field, from, redirect] of MANIFEST_REDIRECTS) {
  test(`a manifest ${field} redirected to an identical copy fails the chain`, { timeout: CHAIN_TIMEOUT_MS }, async () => {
    const subject = await fixture();
    try {
      const to = `vendor/copy/${path.basename(from)}`;
      await copyWithin(subject.application, from, to);
      await editJson(path.join(subject.application, "edict.application.json"), (m) => redirect(m, to));
      const result = runChain(subject.application);
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, new RegExp(`manifest ${field.replace(/[[\].]/g, "\\$&")} must be `));
    } finally {
      await subject.dispose();
    }
  });
}

test("a manifest outputDirectory moved elsewhere fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    await editJson(path.join(subject.application, "edict.application.json"), (m) => { m.outputDirectory = ".build/other"; });
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /manifest outputDirectory must be /);
  } finally {
    await subject.dispose();
  }
});

test("a build lock naming another manifest fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    await copyWithin(subject.application, "edict.application.json", "copy.application.json");
    await editJson(path.join(subject.application, "edict.build-lock.json"), (l) => { l.application.path = "copy.application.json"; });
    await extractProviderPackage(subject, path.join(subject.application, "provider-copy"));
    await flipOneByte(path.join(subject.application, "edict.application.json"), ".build/echo-provider", "provider-copy");
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /build lock must name the compiled manifest edict\.application\.json/);
  } finally {
    await subject.dispose();
  }
});

test("a lawpack published to a second directory fails the chain", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const authoring = path.join(subject.application, "edict.lawpack.json");
    await flipOneByte(authoring, "\"maxReads\": 64", "\"maxReads\": 63");
    await flipOneByte(authoring, "\"outputDirectory\": \"vendor/atom-read\"", "\"outputDirectory\": \"vendor/second\"");
    // Publish the changed lawpack to the second directory, as an author would.
    const toolchain = JSON.parse(await readFile(path.join(subject.root, SHARED_FILES[0]), "utf8"));
    const published = spawnSync(buildCompiler(process.env.EDICT_REPO, toolchain.rust.toolchain), [], {
      cwd: subject.application,
      encoding: "utf8",
      input: `${JSON.stringify({ schema: "edict.compiler.settings/v1", type: "compilerSettings", operation: "build", lawpack: "edict.lawpack.json" })}\n`,
    });
    assert.equal(published.status, 0, published.stdout);
    const result = runChain(subject.application);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /manifest lawpacks\[0\]\.manifest must be vendor\/second\/manifest\.cbor/);
  } finally {
    await subject.dispose();
  }
});

const PACKAGE_OK = /^JEDIT_BOUNDED_READ_PACKAGE_OK a38f1b6694a577d71ce7ff89903a8a014fd8670ab2367bc1f75b93a4d72c0e84$/m;

function runChainAsync(application) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(application, "tests", "package-chain.mjs")], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

proofPart("third")("two concurrent direct runs on one checkout both succeed", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const results = await Promise.all([runChainAsync(subject.application), runChainAsync(subject.application)]);
    for (const result of results) {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, PACKAGE_OK);
    }
  } finally {
    await subject.dispose();
  }
});

for (const [shape, part] of [
  ["linked build root", "base"],
  ["linked output", "third"],
  ["dangling lock", "fourth"],
]) {
  proofPart(part)("the chain never touches the checkout's .build: " + shape, { timeout: CHAIN_TIMEOUT_MS }, async () => {
    const subject = await fixture();
    try {
      const outside = path.join(subject.root, "outside");
      const sentinel = path.join(outside, "echo-provider", "sentinel");
      await mkdir(path.dirname(sentinel), { recursive: true });
      await writeFile(sentinel, "must survive\n");
      const build = path.join(subject.application, ".build");
      if (shape === "linked build root") {
        await symlink(outside, build, "dir");
      } else {
        await mkdir(path.join(build, "echo-provider"), { recursive: true });
        await writeFile(path.join(build, "echo-provider", "sentinel"), "must survive\n");
        if (shape === "linked output") {
          await symlink(outside, path.join(build, "application"), "dir");
        } else {
          await symlink(path.join(outside, "created-by-lock"), path.join(build, ".application.edict-application-build.lock"));
        }
      }
      const before = (await readdir(outside, { recursive: true })).sort();
      const result = runChain(subject.application);
      assert.equal(result.status, 0, `${shape}: ${result.stderr}`);
      assert.match(result.stdout, PACKAGE_OK, shape);
      await access(sentinel);
      assert.deepEqual((await readdir(outside, { recursive: true })).sort(), before, `${shape}: nothing created outside`);
      if (shape !== "linked build root") {
        await access(path.join(build, "echo-provider", "sentinel"));
      }
    } finally {
      await subject.dispose();
    }
  });
}

proofPart("second")("Echo inputs come from the pinned commit's objects, not its working tree", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const toolchain = JSON.parse(await readFile(path.join(subject.root, SHARED_FILES[0]), "utf8"));
    const clone = path.join(subject.root, "echo");
    for (const args of [["clone", "-q", "--shared", "--no-checkout", process.env.ECHO_REPO, clone], ["-C", clone, "checkout", "-q", toolchain.echo.commit]]) {
      assert.equal(spawnSync("git", args, { encoding: "utf8" }).status, 0, args.join(" "));
    }
    const manifestPath = "schemas/edict-provider/package/v1/provider-manifest.echo.json";
    const committed = spawnSync("git", ["-C", clone, "show", `${toolchain.echo.commit}:${manifestPath}`], { encoding: "buffer" }).stdout;
    // An edit saved in Echo's working tree, invisible to the decoded manifest.
    await writeFile(path.join(clone, manifestPath), Buffer.concat([committed, Buffer.from(" ")]));
    const result = runChain(subject.application, { ECHO_REPO: clone });
    assert.equal(result.status, 0, result.stderr);
    const staged = /^JEDIT_BOUNDED_READ_PROVIDER_MANIFEST ([0-9a-f]{64})$/m.exec(result.stdout);
    assert.ok(staged, "the chain names the staged provider manifest");
    assert.equal(staged[1], createHash("sha256").update(committed).digest("hex"));
  } finally {
    await subject.dispose();
  }
});

proofPart("fourth")("a replacement ref for the pinned Echo commit cannot substitute its inputs", { timeout: CHAIN_TIMEOUT_MS }, async () => {
  const subject = await fixture();
  try {
    const toolchain = JSON.parse(await readFile(path.join(subject.root, SHARED_FILES[0]), "utf8"));
    const pinned = toolchain.echo.commit;
    const clone = path.join(subject.root, "echo");
    const git = (...args) => {
      const result = spawnSync("git", ["-C", clone, "-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
        encoding: "buffer",
        env: cleanEnvironment(),
      });
      assert.equal(result.status, 0, `${args.join(" ")}: ${result.stderr}`);
      return result.stdout;
    };
    assert.equal(spawnSync("git", ["clone", "-q", "--shared", "--no-checkout", process.env.ECHO_REPO, clone]).status, 0);
    git("checkout", "-q", pinned);
    const manifestPath = "schemas/edict-provider/package/v1/provider-manifest.echo.json";
    const original = git("--no-replace-objects", "show", `${pinned}:${manifestPath}`);
    await writeFile(path.join(clone, manifestPath), Buffer.concat([original, Buffer.from(" ")]));
    git("commit", "-q", "-a", "-m", "replacement");
    const replacement = git("rev-parse", "HEAD").toString().trim();
    git("replace", pinned, replacement);
    git("checkout", "-q", "--detach", pinned);
    // The replacement is live for plain git, so the chain's own guard is what keeps the original bytes.
    assert.notEqual(git("show", `${pinned}:${manifestPath}`).toString(), original.toString(), "the replacement ref is active in the fixture");
    const result = runChain(subject.application, { ECHO_REPO: clone });
    assert.equal(result.status, 0, result.stderr);
    const staged = /^JEDIT_BOUNDED_READ_PROVIDER_MANIFEST ([0-9a-f]{64})$/m.exec(result.stdout);
    assert.ok(staged);
    assert.equal(staged[1], createHash("sha256").update(original).digest("hex"), "the chain staged the replacement's bytes");
  } finally {
    await subject.dispose();
  }
});
