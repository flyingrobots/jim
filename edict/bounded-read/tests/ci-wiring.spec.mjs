// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Runs in the `quality` job, outside the job it checks, so replacing or
// disabling the bounded-read step cannot also silence this check.

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { assertAggregatePropagates, assertRequiredStep, jobNeeds, parseJob, runAggregateStep } from "./workflow-steps.mjs";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
// #670: the chain runs as three parallel jobs. Every command below must still run in exactly
// one step of exactly the job named here, and `check` must need all three.
const PROOF_JOB = "edict-replace-range";
const PROOF_COMMAND = "node --test edict/replace-range/tests/proof-harness.spec.mjs";
const CHAIN_JOB = "edict-bounded-read-chain";
const W9_JOB = "edict-rope-w9";
const JIM_VERIFY = "node edict/jim/verify.mts";
const INVENTORY = [
  "node --test edict/replace-range-probes/compiler-inventory/draft-modules.test.mjs edict/replace-range-probes/text-boundary/inventory-provenance.test.mjs",
  "node edict/replace-range-probes/compiler-inventory/draft-modules.mjs --check",
].join("\n");
const ROPE_SOURCES_COMMAND = "npm run test:edict-rope";
const ROPE_VENDOR_LINES = {
  compiler: "compiler=$(node --input-type=module -e \"import { buildCompiler } from './edict/replace-range/tests/compiler.mjs'; "
    + "console.log(buildCompiler(process.env.EDICT_REPO, process.env.RUST_TOOLCHAIN));\" | tail -n 1)",
  vendor: "node edict/replace-range/tests/rope-vendor.mjs \"$compiler\"",
  bound: "node edict/replace-range/tests/rope-static-bound.mjs \"$compiler\"",
};
const ROPE_CONSUMER_COMMAND =
  "cargo +${{ steps.toolchain.outputs.rust_toolchain }} test --locked --manifest-path edict/replace-range/rope/runtime/Cargo.toml --test consumer";
const CLEAN_STEP = "Verify authoritative checkouts remain clean";
const SPLIT_JOBS = [PROOF_JOB, CHAIN_JOB, W9_JOB];
const CHAIN_COMMAND = "node --test edict/bounded-read/tests/package-chain.spec.mjs";
const MUTATION_COMMAND = "edict/bounded-read/low-u/mutation.sh";
const CALIBRATION_COMMAND = "edict/bounded-read/low-u/calibration.sh";
const MUTATION_STEP = "W9 low-U mutation run (echo#1085 option 3)";
const WIRING_JOB = "quality";
const WIRING_COMMAND = "node --test edict/bounded-read/tests/ci-wiring.spec.mjs";
const AGGREGATE_JOB = "check";
// #469: the jedit-echo-host tests (charge pins, schema-2 rows, negatives).
const HOST_TESTS_JOB = "echo-host-tests";
const HOST_TESTS_COMMAND = "node scripts/ci/host-tests.mjs ${{ matrix.part }}";
const AGGREGATE_STEP = "Verify required jobs";
// E5: the Rust, Edict and Echo jobs run only when the plan says so; `check` accepts their
// skip only when the plan's `heavy` output is exactly false.
const NO_TEXT_JOB = "echo-no-text-intrinsic";
const NO_TEXT_COMMAND = 'node scripts/ci/echo-no-text-intrinsic.mjs "$GITHUB_WORKSPACE/echo"';
const HEAVY_JOBS = [...SPLIT_JOBS, NO_TEXT_JOB, HOST_TESTS_JOB];
const HEAVY_IF = "needs.plan.outputs.heavy == 'true'";
const HEAVY_OUTPUT_LINE = "      heavy: ${{ steps.plan.outputs.heavy }}\n";
const ALWAYS_REQUIRED = ["plan", "build", WIRING_JOB];
// E5: a push compares with the previous push, not with main, so only a pull request may skip.
const FULL_CI_EXPRESSION =
  "${{ github.event_name == 'push' ||"
  + " github.event_name == 'workflow_dispatch' && inputs.full ||"
  + " github.event_name == 'pull_request' && (contains(github.event.pull_request.labels.*.name, 'full-ci')"
  + " || startsWith(github.head_ref, 'release/')) }}";

async function workflowText() {
  return readFile(path.join(projectRoot, ".github", "workflows", "ci.yml"), "utf8");
}

function assertWired(workflow) {
  const heavy = { allowedIf: HEAVY_IF };
  assertRequiredStep(workflow, PROOF_JOB, PROOF_COMMAND, heavy);
  for (const command of [INVENTORY, ROPE_SOURCES_COMMAND]) {
    assertRequiredStep(workflow, PROOF_JOB, command, { ...heavy, part: "base" });
  }
  assertRequiredStep(workflow, CHAIN_JOB, CHAIN_COMMAND, heavy);
  assertRequiredStep(workflow, W9_JOB, JIM_VERIFY, { ...heavy, part: "jim" });
  assertRequiredStep(workflow, W9_JOB, MUTATION_COMMAND, { ...heavy, part: "mutation" });
  assertRequiredStep(workflow, W9_JOB, CALIBRATION_COMMAND, { ...heavy, part: "calibration" });
  assertRequiredStep(workflow, W9_JOB, Object.values(ROPE_VENDOR_LINES).join("\n"), { ...heavy, part: "rope" });
  assertRequiredStep(workflow, W9_JOB, ROPE_CONSUMER_COMMAND, { ...heavy, part: "rope" });
  // Each split job still ends by proving the authoritative checkouts are clean.
  for (const job of SPLIT_JOBS) {
    const jobSteps = parseJob(workflow, job).steps;
    const steps = jobSteps.filter((step) => step.name === CLEAN_STEP);
    assert.equal(steps.length, 1, `job ${job} must have one step named ${CLEAN_STEP}`);
    assert.equal(jobSteps.at(-1), steps[0], `${CLEAN_STEP} must be the last step of job ${job}`);
    for (const key of ["if", "continue-on-error", "shell"]) {
      assert.equal(steps[0][key], undefined, `the ${CLEAN_STEP} step of ${job} must not set ${key}`);
    }
    assert.match(steps[0].run, /for repository in jedit edict echo; do/, `job ${job} must check jedit, edict and echo`);
    assert.match(steps[0].run, /status --porcelain=v1 --untracked-files=all/, `job ${job} must check for untracked files too`);
  }
  assertRequiredStep(workflow, WIRING_JOB, WIRING_COMMAND);
  assertRequiredStep(workflow, HOST_TESTS_JOB, HOST_TESTS_COMMAND, heavy);
  assertRequiredStep(workflow, NO_TEXT_JOB, NO_TEXT_COMMAND, heavy);
  const planStep = parseJob(workflow, "plan").steps.find((step) => step.id === "plan");
  assert.ok(planStep, "the plan job must have its plan step");
  assert.equal(planStep["env.FULL_CI"], FULL_CI_EXPRESSION, "every push, and only a pull request, may skip the heavy jobs");
  const planJob = workflow.slice(workflow.indexOf("\n  plan:\n"), workflow.indexOf("\n  build:\n"));
  assert.ok(planJob.includes(HEAVY_OUTPUT_LINE), "the plan job must publish the heavy output");
  const needs = jobNeeds(workflow, AGGREGATE_JOB);
  for (const job of [...HEAVY_JOBS, ...ALWAYS_REQUIRED]) {
    assert.ok(needs.includes(job), `the ${AGGREGATE_JOB} aggregate must need ${job}`);
  }
  assertAggregatePropagates(workflow, AGGREGATE_JOB, AGGREGATE_STEP, [...SPLIT_JOBS, WIRING_JOB, HOST_TESTS_JOB, NO_TEXT_JOB, "plan", "build"], HEAVY_JOBS);
}

test("the required aggregate depends on the bounded-read chain step and on this check", async () => {
  assertWired(await workflowText());
});

test("the wiring check refuses each way of bypassing the chain step", async () => {
  const workflow = await workflowText();
  const step = `        run: ${CHAIN_COMMAND}\n`;
  const job = `  ${CHAIN_JOB}:\n`;
  const ignoringShell = "bash -c 'exit 0' {0}";
  const chainGate = `    name: edict / bounded-read package chain\n    needs: [ plan ]\n    if: ${HEAVY_IF}\n`;
  const once = /^job edict-bounded-read-chain must run .* in exactly one step\n/;
  const needs = /^ {4}needs: \[ (.*) \]$/m.exec(workflow.slice(workflow.indexOf(`\n  ${AGGREGATE_JOB}:\n`)));
  assert.ok(needs);
  for (const [label, mutated, diagnostic] of [
    ["disabled step", workflow.replace(step, `        if: \${{ false }}\n${step}`), /^the step running .* must not set if\n/],
    ["tolerated step", workflow.replace(step, `        continue-on-error: true\n${step}`), /^the step running .* must not set continue-on-error\n/],
    ["commented command", workflow.replace(step, `        run: "true"\n        # ${CHAIN_COMMAND}\n`), once],
    ["replaced command", workflow.replace(step, "        run: node --version\n"), once],
    ["disabled job", workflow.replace(chainGate, chainGate.replace(HEAVY_IF, "${{ false }}")), /^job edict-bounded-read-chain must set if to exactly: /],
    ["second if on the job", workflow.replace(job, `${job}    if: \${{ false }}\n`), /^job edict-bounded-read-chain sets the key if twice/],
    ["step shell", workflow.replace(step, `        shell: ${ignoringShell}\n${step}`), /^the step running .* must not set shell\n/],
    [
      "job default shell",
      workflow.replace(job, `${job}    defaults:\n      run:\n        shell: ${ignoringShell}\n`),
      /^job edict-bounded-read-chain must use the default shell/,
    ],
    [
      "workflow default shell",
      workflow.replace("\njobs:\n", `\ndefaults:\n  run:\n    shell: ${ignoringShell}\n\njobs:\n`),
      /^the workflow must use the default shell/,
    ],
    [
      "quoted root defaults",
      workflow.replace("\njobs:\n", `\n"defaults":\n  run:\n    shell: ${ignoringShell}\n\njobs:\n`),
      /^unsupported workflow line at the workflow root/,
    ],
    ["chain job not required", workflow.replace(needs[0], needs[0].replace(`, ${CHAIN_JOB}`, "")), /^the check aggregate must need edict-bounded-read-chain/],
    ["proof job not required", workflow.replace(needs[0], needs[0].replace(`, ${PROOF_JOB}`, "")), /^the check aggregate must need edict-replace-range/],
    ["rope and W9 job not required", workflow.replace(needs[0], needs[0].replace(`, ${W9_JOB}`, "")), /^the check aggregate must need edict-rope-w9/],
    [
      "proof harness removed",
      workflow.replace(`        run: ${PROOF_COMMAND}\n`, "        run: node --version\n"),
      /^job edict-replace-range must run .* in exactly one step\n/,
    ],
    [
      "mutation run removed",
      workflow.replace(`        run: ${MUTATION_COMMAND}\n`, "        run: node --version\n"),
      /^job edict-rope-w9 must run .* in exactly one step\n/,
    ],
    [
      "calibration removed",
      workflow.replace(`        run: ${CALIBRATION_COMMAND}\n`, "        run: node --version\n"),
      /^job edict-rope-w9 must run .* in exactly one step\n/,
    ],
    [
      "clean check removed from a split job",
      workflow.replace(
        `      - name: ${CLEAN_STEP}\n        run: |\n          for repository in jedit edict echo; do`,
        `      - name: ${CLEAN_STEP}\n        run: |\n          for repository in jedit edict; do`,
      ),
      /^job edict-replace-range must check jedit, edict and echo/,
    ],
    [
      "aggregate step shell",
      workflow.replace(`      - name: ${AGGREGATE_STEP}\n`, `      - name: ${AGGREGATE_STEP}\n        shell: ${ignoringShell}\n`),
      /^the Verify required jobs step must not set shell\n/,
    ],
    [
      "aggregate tolerated",
      workflow.replace(`      - name: ${AGGREGATE_STEP}\n`, `      - name: ${AGGREGATE_STEP}\n        continue-on-error: true\n`),
      /^the Verify required jobs step must not set continue-on-error\n/,
    ],
    ["aggregate not always", workflow.replace("    if: always()\n", ""), /^job check must run with if: always\(\)\n/],
    [
      "chain result ignored",
      workflow.replace(' "$EDICT_BOUNDED_READ_CHAIN_RESULT"', ""),
      /^the Verify required jobs step must fail when edict-bounded-read-chain fails/,
    ],
    [
      "proof result ignored",
      workflow.replace('for result in "$EDICT_REPLACE_RANGE_RESULT" ', "for result in "),
      /^the Verify required jobs step must fail when edict-replace-range fails/,
    ],
    ["rope and W9 result ignored", workflow.replace(' "$EDICT_ROPE_W9_RESULT"', ""), /^the Verify required jobs step must fail when edict-rope-w9 fails/],
    [
      "failure not propagated",
      workflow.replace('          exit "$failed"\n', "          exit 0\n"),
      /^the Verify required jobs step must fail when edict-replace-range fails/,
    ],
    [
      "failure reset",
      workflow.replace('          exit "$failed"\n', '          failed=0\n          exit "$failed"\n'),
      /^the Verify required jobs step must fail when edict-replace-range fails/,
    ],
    [
      "swallowed by a pipe",
      workflow.replace(
        '          exit "$failed"\n',
        '          if [[ "$failed" != 0 ]]; then\n            false | true\n            exit 0\n          fi\n          exit 0\n',
      ),
      /^the Verify required jobs step must fail when edict-replace-range fails/,
    ],
    // A trailing space after the backslash ends the line, so `exit 0` runs.
    [
      "trailing whitespace",
      workflow.replace('          exit "$failed"\n', '          echo \\ \n          exit 0\n          exit "$failed"\n'),
      /^the Verify required jobs step must fail when edict-replace-range fails/,
    ],
    [
      "aggregate job default shell",
      workflow.replace("    if: always()\n", `    if: always()\n    defaults:\n      run:\n        shell: ${ignoringShell}\n`),
      /^job check must use the default shell/,
    ],
    ["host tests not required", workflow.replace(needs[0], needs[0].replace(`, ${HOST_TESTS_JOB}`, "")), /^the check aggregate must need echo-host-tests/],
    [
      "host tests result ignored",
      workflow.replace(' "$ECHO_HOST_TESTS_RESULT"; do', "; do"),
      /^the Verify required jobs step must fail when echo-host-tests fails/,
    ],
    [
      "no-text result ignored",
      workflow.replace(' "$ECHO_NO_TEXT_INTRINSIC_RESULT" "$ECHO_HOST', ' "$ECHO_HOST'),
      /^the Verify required jobs step must fail when echo-no-text-intrinsic fails/,
    ],
    ["plan result ignored", workflow.replace('for result in "$PLAN_RESULT" ', "for result in "), /^the Verify required jobs step must fail when plan fails/],
    [
      "skip accepted whatever the plan says",
      workflow.replace('! ( "$PLAN_HEAVY" == "false" && "$result" == "skipped" )', '"$result" != "skipped"'),
      /^the Verify required jobs step must fail when edict-replace-range is skipped while heavy is "true"/,
    ],
    [
      "skip accepted unless heavy is true",
      workflow.replace('"$PLAN_HEAVY" == "false"', '"$PLAN_HEAVY" != "true"'),
      /^the Verify required jobs step must fail when edict-replace-range is skipped while heavy is ""/,
    ],
    [
      "heavy matched as a pattern",
      workflow.replace('"$PLAN_HEAVY" == "false"', '"$PLAN_HEAVY" == *false*'),
      /^the Verify required jobs step must fail when edict-replace-range is skipped while heavy is "false "/,
    ],
    [
      "failure accepted when heavy is false",
      workflow.replace('"$result" == "skipped" )', '"$result" != "success" )'),
      /^the Verify required jobs step must fail when edict-replace-range is failure, even when heavy is false/,
    ],
    [
      "heavy never read",
      workflow.replace("          PLAN_HEAVY: ${{ needs.plan.outputs.heavy }}\n", ""),
      /^the Verify required jobs step must pass when the plan skips/,
    ],
    [
      "heavy read from another job",
      workflow.replace("${{ needs.plan.outputs.heavy }}", "${{ needs.build.outputs.heavy }}"),
      /^the Verify required jobs step must pass when the plan skips/,
    ],
    [
      "always-required job may be skipped",
      workflow.replace(
        '"$QUALITY_RESULT"; do\n            if [[ "$result" != "success" ]]; then',
        '"$QUALITY_RESULT"; do\n            if [[ "$result" != "success" && "$result" != "skipped" ]]; then',
      ),
      /^the Verify required jobs step must fail when quality is skipped, even when heavy is false/,
    ],
    ["chain job gate widened", workflow.replace(chainGate, `${chainGate.trimEnd()} || true\n`), /^job edict-bounded-read-chain must set if to exactly: /],
    [
      "chain job gate removed",
      workflow.replace(chainGate, chainGate.replace(`    if: ${HEAVY_IF}\n`, "")),
      /^job edict-bounded-read-chain must set if to exactly: /,
    ],
    [
      "chain job gate reads another output",
      workflow.replace(chainGate, chainGate.replace(HEAVY_IF, "needs.plan.outputs.full == 'true'")),
      /^job edict-bounded-read-chain must set if to exactly: /,
    ],
    [
      "host job gate removed",
      workflow.replace(
        "  echo-host-tests:\n    name: echo / jedit-echo-host tests\n    needs: [ plan ]\n    if: needs.plan.outputs.heavy == 'true'\n",
        "  echo-host-tests:\n    name: echo / jedit-echo-host tests\n    needs: [ plan ]\n",
      ),
      /^job echo-host-tests must set if to exactly: /,
    ],
    [
      "no-text job needs no plan",
      workflow.replace(
        "  echo-no-text-intrinsic:\n    name: echo / no text intrinsic\n    needs: [ plan ]\n",
        "  echo-no-text-intrinsic:\n    name: echo / no text intrinsic\n    needs: [ build ]\n",
      ),
      /^job echo-no-text-intrinsic must need plan/,
    ],
    [
      "no-text step removed",
      workflow.replace(`        run: ${NO_TEXT_COMMAND}\n`, "        run: node --version\n"),
      /^job echo-no-text-intrinsic must run .* in exactly one step\n/,
    ],
    [
      "push to a side branch may skip",
      workflow.replace("github.event_name == 'push' || ", "github.event_name == 'push' && github.ref == 'refs/heads/main' || "),
      /^every push, and only a pull request, may skip the heavy jobs/,
    ],
    ["plan stops publishing heavy", workflow.replace(HEAVY_OUTPUT_LINE, ""), /^the plan job must publish the heavy output/],
    ["no-text job not required", workflow.replace(needs[0], needs[0].replace(`, ${NO_TEXT_JOB}`, "")), /^the check aggregate must need echo-no-text-intrinsic/],
    [
      "host tests removed",
      workflow.replace(`        run: ${HOST_TESTS_COMMAND}\n`, "        run: cargo --version\n"),
      /^job echo-host-tests must run .* in exactly one step\n/,
    ],
    [
      "wiring check removed",
      workflow.replace(`        run: ${WIRING_COMMAND}\n`, "        run: node --version\n"),
      /^job quality must run .* in exactly one step\n/,
    ],
  ]) {
    assert.notEqual(mutated, workflow, label);
    assert.throws(() => assertWired(mutated), { message: diagnostic }, label);
  }
});

test("the build may be skipped only when the plan found no code change", async () => {
  const workflow = await workflowText();
  const run = (result, code) =>
    runAggregateStep(workflow, AGGREGATE_JOB, AGGREGATE_STEP, { build: result }, { "plan.code": code, "plan.heavy": "false" });
  assert.equal(run("skipped", "false"), 0);
  assert.equal(run("success", "true"), 0);
  for (const code of ["true", "", "False", "false "]) assert.notEqual(run("skipped", code), 0, code);
  for (const result of ["failure", "cancelled"]) assert.notEqual(run(result, "false"), 0, result);
  assert.equal(parseJob(workflow, "build").keys.if, "needs.plan.outputs.code == 'true'");
});

test("the low-U mutation run is a labelled step that never builds in the ordinary target directory", async () => {
  const workflow = await workflowText();
  assert.ok(workflow.includes(`      - name: ${MUTATION_STEP}\n`), "the step carries its label");
  const step = workflow.slice(workflow.indexOf(`- name: ${MUTATION_STEP}`)).split("\n      - name:")[0];
  assert.ok(!step.includes("CARGO_TARGET_DIR"), "the step takes no shared target directory");
});

for (const [name, line] of Object.entries(ROPE_VENDOR_LINES)) {
  test(`the W9 job requires the rope ${name} command`, async () => {
    const workflow = await workflowText();
    const mutated = workflow.replace(`          ${line}\n`, "");
    assert.notEqual(mutated, workflow);
    assert.throws(() => assertWired(mutated), { message: /^job edict-rope-w9 must run `compiler=/ });
  });
}

test("each matrix is exhaustive and every proof receives its matrix partition", async () => {
  const workflow = await workflowText();
  for (const job of SPLIT_JOBS) {
    const parts = job === W9_JOB ? "[rope, mutation, calibration, jim]" : "[base, second, third, fourth]";
    const body = workflow.split("\n  " + job + ":\n")[1].split(/\n  [\w-]+:\n/)[0];
    const strategy = body.match(/^    strategy:\n(?:^ {6,}.*\n)+/m)?.[0];
    assert.equal(strategy, "    strategy:\n      fail-fast: false\n      matrix:\n        part: " + parts + "\n");
    if (job === W9_JOB) continue;
    const command = job === PROOF_JOB ? PROOF_COMMAND : CHAIN_COMMAND;
    const step = parseJob(workflow, job).steps.find(s => s.run === command);
    assert.equal(step["env.JIM_PROOF_PART"], "${{ matrix.part }}");
  }
});

test("the W9 job cannot drop a required proof by changing its partition", async () => {
  const workflow = await workflowText();
  for (const part of ["rope", "mutation", "calibration", "jim"]) {
    const condition = "if: matrix.part == '" + part + "'";
    const changed = workflow.replace(condition, "if: matrix.part == 'missing'");
    assert.notEqual(changed, workflow);
    assert.throws(() => assertWired(changed), /unexpected matrix condition/);
  }
});

test("every ReplaceRange partition builds the pinned compiler before timing proofs", async () => {
  const workflow = await workflowText();
  const command = "node --input-type=module -e \"import { buildCompiler } from './edict/replace-range/tests/compiler.mjs';"
    + " buildCompiler(process.env.EDICT_REPO, process.env.RUST_TOOLCHAIN);\"";
  assertRequiredStep(workflow, PROOF_JOB, command, { allowedIf: HEAVY_IF });
  const { steps } = parseJob(workflow, PROOF_JOB);
  const build = steps.findIndex(step => step.run === command);
  const proof = steps.findIndex(step => step.run === PROOF_COMMAND);
  assert.ok(build >= 0 && build < proof);
  for (const key of ["env.EDICT_REPO", "env.CARGO_TARGET_DIR"]) {
    assert.ok(steps[build][key]);
    assert.equal(steps[build][key], steps[proof][key]);
  }
  assert.equal(steps[build]["env.RUST_TOOLCHAIN"], "${{ steps.toolchain.outputs.rust_toolchain }}");
});
