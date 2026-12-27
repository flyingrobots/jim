// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { access, cp, mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { base as test, proofPart } from "./proof-part.mts";
import { fileURLToPath } from "node:url";

import { decode, encode } from "cbor-x";

import { verificationEvidence } from "./verification-evidence.mjs";

const testDirectory = path.dirname(fileURLToPath(import.meta.url));
const applicationRoot = path.resolve(testDirectory, "..");
const projectRoot = path.resolve(applicationRoot, "../..");
const edictRepository = process.env.EDICT_REPO;
const echoRepository = process.env.ECHO_REPO;

function requireToolchainEnvironment() {
  assert.ok(edictRepository, "EDICT_REPO must name the exact Edict checkout");
  assert.ok(echoRepository, "ECHO_REPO must name the exact Echo checkout");
}

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "jedit-replace-range-proof-"));
  const fixtureProject = path.join(root, "jedit");
  const fixtureApplication = path.join(fixtureProject, "edict", "replace-range");
  await mkdir(path.dirname(fixtureApplication), { recursive: true });
  await cp(applicationRoot, fixtureApplication, {
    recursive: true,
    filter: (source) => source !== path.join(applicationRoot, ".build"),
  });
  await mkdir(path.join(fixtureProject, ".github", "workflows"), {
    recursive: true,
  });
  for (const relative of [
    ".github/workflows/ci.yml",
    "package.json",
    "package-lock.json",
  ]) {
    await cp(path.join(projectRoot, relative), path.join(fixtureProject, relative));
  }
  await symlink(
    path.join(projectRoot, "node_modules"),
    path.join(fixtureProject, "node_modules"),
    "dir",
  );
  return {
    root,
    project: fixtureProject,
    application: fixtureApplication,
    async dispose() {
      await rm(root, { recursive: true, force: true });
    },
  };
}

function runBuild(fixtureProject, overrides = {}) {
  return spawnSync("bash", ["edict/replace-range/tests/build.sh"], {
    cwd: fixtureProject,
    encoding: "utf8",
    env: {
      ...process.env,
      EDICT_REPO: edictRepository,
      ECHO_REPO: echoRepository,
      ...overrides,
    },
    timeout: 600_000,
  });
}

function assertCommandCompleted(result) {
  assert.equal(result.error, undefined, result.error?.message);
  assert.notEqual(result.status, null, `command terminated by ${result.signal}`);
}

test("rejects_non_git_toolchain_inputs", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const fakeEdict = path.join(subject.root, "fake-edict");
    const fakeEcho = path.join(subject.root, "fake-echo");
    const fakeEdictBinary = path.join(fakeEdict, "target", "debug", "edict");
    const providerSource = path.join(
      echoRepository,
      "schemas",
      "edict-provider",
      "package",
      "v1",
    );
    const fakeProvider = path.join(
      fakeEcho,
      "schemas",
      "edict-provider",
      "package",
      "v1",
    );
    await mkdir(path.dirname(fakeEdictBinary), { recursive: true });
    await mkdir(path.dirname(fakeProvider), { recursive: true });
    await symlink(path.join(edictRepository, "target", "debug", "edict"), fakeEdictBinary);
    await cp(providerSource, fakeProvider, { recursive: true });

    const result = runBuild(subject.project, {
      EDICT_REPO: fakeEdict,
      ECHO_REPO: fakeEcho,
    });
    assertCommandCompleted(result);
    assert.notEqual(
      result.status,
      0,
      "non-Git toolchain directories must be rejected before publication or application build",
    );
  } finally {
    await subject.dispose();
  }
});

test("rejects_wrong_commit_toolchain_inputs", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const lockPath = path.join(subject.application, "edict.toolchain-lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    lock.edict.commit = "0".repeat(40);
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    const result = runBuild(subject.project);
    assertCommandCompleted(result);
    assert.notEqual(result.status, 0, "a wrong Edict commit must be rejected");
  } finally {
    await subject.dispose();
  }
});

test("lawpack_check_only_rejects_drift_without_repairing_it", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const digestPath = path.join(
      subject.application,
      "vendor",
      "jedit-text",
      "manifest.sha256",
    );
    const corruptDigest = `sha256:${"0".repeat(64)}\n`;
    await writeFile(digestPath, corruptDigest);

    const result = runBuild(subject.project);
    assertCommandCompleted(result);
    assert.notEqual(result.status, 0, "drift must fail instead of being repaired");
    assert.equal(
      await readFile(digestPath, "utf8"),
      corruptDigest,
      "check-only validation must leave the drifted artifact untouched",
    );
  } finally {
    await subject.dispose();
  }
});

test(
  "rejects_package_whose_recomputed_identity_differs_from_report_subject",
  { timeout: 120_000 },
  async () => {
    requireToolchainEnvironment();
    const subject = await fixture();
    try {
      const build = runBuild(subject.project);
      assertCommandCompleted(build);
      assert.equal(build.status, 0, build.stderr);

      const outputDirectory = path.join(subject.application, ".build", "application");
      const packagePath = path.join(outputDirectory, "executable-operation-package.cbor");
      const executablePackage = decode(await readFile(packagePath));
      const program = decode(executablePackage.program);
      const alteredCore = Buffer.from(program.core_artifact);
      alteredCore[0] ^= 1;
      program.core_artifact = alteredCore;
      executablePackage.program = encode(program);
      await writeFile(packagePath, encode(executablePackage));

      const assertion = spawnSync(
        process.execPath,
        [path.join(subject.application, "tests", "assert-build-output.mjs"), outputDirectory],
        { cwd: subject.project, encoding: "utf8", timeout: 30_000 },
      );
      assertCommandCompleted(assertion);
      assert.notEqual(
        assertion.status,
        0,
        "a report for the original package must not authorize altered embedded Core bytes",
      );
    } finally {
      await subject.dispose();
    }
  },
);

proofPart("second")(
  "preserves_nominal_exact_length_buffer_and_head_identities",
  { timeout: 120_000 },
  async () => {
    requireToolchainEnvironment();
    const subject = await fixture();
    try {
      const build = runBuild(subject.project);
      assertCommandCompleted(build);
      assert.equal(build.status, 0, build.stderr);

      const packageBytes = await readFile(
        path.join(
          subject.application,
          ".build",
          "application",
          "executable-operation-package.cbor",
        ),
      );
      const executablePackage = decode(packageBytes);
      const program = decode(executablePackage.program);
      const core = decode(program.core_artifact);
      for (const recordName of ["ReplaceRangeInput", "ReplaceRangeBoundary"]) {
        const record = core.types[recordName];
        assert.equal(record.kind, "Record");
        for (const [field, contract] of [
          ["bufferId", "jedit.text@1.BufferId"],
          ["basisHeadId", "jedit.text@1.HeadId"],
        ]) {
          assert.equal(record.fields[field], contract);
          const nominal = core.types[record.fields[field]];
          assert.equal(nominal.kind, "Nominal");
          assert.equal(nominal.contract, contract);
          assert.deepEqual(
            core.types[nominal.representation],
            { kind: "Bytes", min: 32, max: 32 },
            `${recordName}.${field} must resolve to its nominal exact 32-byte contract`,
          );
        }
      }
    } finally {
      await subject.dispose();
    }
  },
);

proofPart("second")("freshly_compiled_package_must_execute_in_echo", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const isolatedEdict = path.join(subject.root, "edict");
    const clone = spawnSync("git", [
      "clone", "--quiet", "--no-hardlinks", edictRepository, isolatedEdict,
    ], { encoding: "utf8" });
    assertCommandCompleted(clone);
    assert.equal(clone.status, 0, clone.stderr);
    const defaultBinary = path.join(isolatedEdict, "target", "debug", "edict");
    await assert.rejects(access(defaultBinary), { code: "ENOENT" });
    const result = runBuild(subject.project, {
      EDICT_REPO: isolatedEdict,
      CARGO_TARGET_DIR: path.resolve(
        process.env.CARGO_TARGET_DIR ?? path.join(edictRepository, "target"),
      ),
    });
    assertCommandCompleted(result);
    assert.equal(result.status, 0, result.stderr);
    await assert.rejects(access(defaultBinary), { code: "ENOENT" });
    assert.ok(
      result.stdout.includes("JEDIT_EDICT_PURE_RUNTIME_OK"),
      "a verified package alone is insufficient: the runtime conformance test must execute",
    );
  } finally {
    await subject.dispose();
  }
});

proofPart("third")("repeated_public_builds_preserve_core_and_package_bytes", { timeout: 300_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const outputDirectory = path.join(subject.application, ".build", "application");
    const readArtifacts = async () => {
      const packageBytes = await readFile(
        path.join(outputDirectory, "executable-operation-package.cbor"),
      );
      const program = decode(decode(packageBytes).program);
      return {
        core: program.core_artifact,
        targetIr: program.target_ir_artifact,
        projection: program.result_projection_artifact,
        package: packageBytes,
        report: await readFile(path.join(outputDirectory, "verification-report.cbor")),
      };
    };
    const first = runBuild(subject.project);
    assertCommandCompleted(first);
    assert.equal(first.status, 0, first.stderr);
    const firstBytes = await readArtifacts();
    const second = runBuild(subject.project);
    assertCommandCompleted(second);
    assert.equal(second.status, 0, second.stderr);
    assert.deepEqual(
      await readArtifacts(),
      firstBytes,
      "every artifact must be byte-identical for the same source and closure",
    );
  } finally {
    await subject.dispose();
  }
});

test("rejects_buffer_id_head_id_substitution", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const sourcePath = path.join(
      subject.application,
      "src",
      "ReplaceRange.edict",
    );
    const source = await readFile(sourcePath, "utf8");
    const crossed = source
      .replace("bufferId: input.bufferId,", "bufferId: input.basisHeadId,")
      .replace("basisHeadId: input.basisHeadId,", "basisHeadId: input.bufferId,");
    assert.notEqual(
      crossed,
      source,
      "the negative witness must cross the two identities",
    );
    await writeFile(sourcePath, crossed);

    const result = runBuild(subject.project);
    assertCommandCompleted(result);
    assert.notEqual(result.status, 0, "BufferId and HeadId must not be substitutable");
    assert.match(
      `${result.stdout}\n${result.stderr}`,
      /TypeMismatch/,
      "the imported nominal boundary must reject the crossed assignment",
    );
  } finally {
    await subject.dispose();
  }
});

test("verification_report_identity_is_verifier_specific", () => {
  const common = {
    executableSubjectId: {
      coordinate: "echo.executable-subject/v1",
      digest: `sha256:${"1".repeat(64)}`,
    },
    reportArtifactId: {
      coordinate: "verifier-report.echo-operation",
      domain: "echo.operation-package-verifier-report/v1",
      digest: `sha256:${"2".repeat(64)}`,
      rawSha256: "3".repeat(64),
    },
    report: {
      apiVersion: "echo.operation-package-verifier-report/v1",
      diagnosticAbi: {
        id: "edict.diagnostics/v1",
        digest: ["sha256", Buffer.alloc(32, 4)],
      },
      outcome: "accepted",
    },
  };
  const provider = {
    coordinate: "echo.edict-provider@1",
    digest: `sha256:${"5".repeat(64)}`,
    verifier: {
      coordinate: "echo.dpo.verifier/component@1",
      sha256: "6".repeat(64),
      contract: {
        coordinate: "echo.dpo.verifier/v1",
        digest: `sha256:${"8".repeat(64)}`,
      },
    },
    targetProfile: {
      coordinate: "echo.dpo@1",
      digest: `sha256:${"9".repeat(64)}`,
    },
  };
  const original = verificationEvidence({ ...common, provider });
  const changed = verificationEvidence({
    ...common,
    provider: {
      ...provider,
      verifier: { ...provider.verifier, sha256: "7".repeat(64) },
    },
  });
  assert.notEqual(
    original.identity.digest,
    changed.identity.digest,
    "different verifier identities must produce different VerificationReportIds",
  );
});

proofPart("fourth")("rejects_drifted_build_and_executable_subject_locks", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const lockPath = path.join(subject.application, "edict.build-lock.json");
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    lock.artifacts.core.digest = `sha256:${"0".repeat(64)}`;
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    const build = runBuild(subject.project);
    assertCommandCompleted(build);
    assert.notEqual(
      build.status,
      0,
      "a changed exact-artifact expectation must fail the package-chain gate",
    );
  } finally {
    await subject.dispose();
  }
});

proofPart("fourth")("rejects_drifted_executable_subject_lock", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const lockPath = path.join(
      subject.application,
      "edict.executable-subject-lock.json",
    );
    const lock = JSON.parse(await readFile(lockPath, "utf8"));
    lock.reference.digest = `sha256:${"0".repeat(64)}`;
    await writeFile(lockPath, `${JSON.stringify(lock, null, 2)}\n`);

    const build = runBuild(subject.project);
    assertCommandCompleted(build);
    assert.notEqual(
      build.status,
      0,
      "a changed executable-subject expectation must fail the package-chain gate",
    );
  } finally {
    await subject.dispose();
  }
});

test("required_ci_executes_the_exact_package_chain", async () => {
  const workflow = await readFile(
    path.join(projectRoot, ".github", "workflows", "ci.yml"),
    "utf8",
  );
  assert.match(workflow, /^  edict-replace-range:\n/m);
  assert.match(workflow, /name: edict \/ replace-range package and pure runtime chain/);
  assert.match(
    workflow,
    /node --test edict\/replace-range\/tests\/proof-harness\.spec\.mjs/,
  );
  assert.match(
    workflow,
    /ref: \$\{\{ github\.event\.pull_request\.head\.sha \|\| github\.sha \}\}/,
  );
  assert.match(workflow, /git rev-parse HEAD/);
  assert.match(
    workflow,
    new RegExp(
      String.raw`needs: \[ plan, build, test-shards, quality, release-gate, edict-replace-range, edict-bounded-read-chain,`
        + String.raw` edict-rope-w9, echo-no-text-intrinsic, echo-host-tests \]`,
    ),
  );
});

proofPart("third")("compiler_selection_helper_is_bound_by_the_build_source_closure", { timeout: 120_000 }, async () => {
  requireToolchainEnvironment();
  const subject = await fixture();
  try {
    const build = runBuild(subject.project);
    assertCommandCompleted(build);
    assert.equal(build.status, 0, build.stderr);
    const output = path.join(subject.application, ".build", "application");
    const checker = path.join(subject.application, "tests", "assert-build-output.mjs");
    const baseline = spawnSync(process.execPath, [checker, output], {
      encoding: "utf8",
    });
    assertCommandCompleted(baseline);
    assert.equal(baseline.status, 0, baseline.stderr);
    const helper = path.join(subject.application, "tests", "compiler.mjs");
    await writeFile(helper, `${await readFile(helper, "utf8")}\n// changed compiler selection\n`);
    const checked = spawnSync(process.execPath, [checker, output], { encoding: "utf8" });
    assertCommandCompleted(checked);
    assert.notEqual(checked.status, 0, "compiler selection is part of the locked proof inputs");
    assert.match(checked.stderr, /the exact build closure differs from edict\.build-lock\.json/);
  } finally {
    await subject.dispose();
  }
});
