// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Reads the jobs and steps of .github/workflows/ci.yml. The repository has no
// YAML dependency, so this accepts only the block-style subset the workflow
// uses (two-space indentation, plain `key: value` keys, `key: |` block
// scalars, `- ` step items) and refuses anything else it meets at the root or
// inside a job (quoted keys, flow mappings, anchors), so an unexpected
// construct fails the check instead of being skipped.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const JOB_INDENT = 2;
const JOB_KEY_INDENT = 4;
const STEP_INDENT = 6;
const STEP_KEY_INDENT = 8;
const STEP_MAP_INDENT = 10;

function indentOf(line) {
  return line.length - line.trimStart().length;
}

function isBlank(line) {
  const trimmed = line.trim();
  return trimmed === "" || trimmed.startsWith("#");
}

function keyValue(text, where) {
  const match = /^([A-Za-z0-9_-]+):(?: (.*))?$/.exec(text);
  assert.ok(match, `unsupported workflow line ${where}: ${text}`);
  return [match[1], match[2] ?? ""];
}

/** Returns the workflow's root keys, refusing any root syntax this reader does not support. */
export function rootKeys(workflow) {
  return workflow.split("\n")
    .filter((line) => !isBlank(line) && indentOf(line) === 0)
    .map((line) => keyValue(line, "at the workflow root")[0]);
}

/** Returns the jobs a job `needs`, from the flow list form `[ a, b ]`. */
export function jobNeeds(workflow, name) {
  const needs = parseJob(workflow, name).keys.needs ?? "";
  const match = /^\[ ?([A-Za-z0-9_, -]*?) ?\]$/.exec(needs);
  assert.ok(match, `job ${name} must list its needs as [ a, b ]`);
  return match[1].split(",").map((need) => need.trim()).filter(Boolean);
}

/** Returns the lines of job `name` under `jobs:`, comments removed. */
function jobLines(workflow, name) {
  const lines = workflow.split("\n");
  const start = lines.findIndex((line) => line === `${" ".repeat(JOB_INDENT)}${name}:`);
  assert.ok(start >= 0, `workflow has no job ${name}`);
  const body = [];
  for (const line of lines.slice(start + 1)) {
    if (!isBlank(line) && indentOf(line) <= JOB_INDENT) {
      break;
    }
    body.push(line);
  }
  return body;
}

/** Reads a scalar or a `|` block scalar starting at `lines[index]`. */
function readValue(lines, index, keyIndent, inline) {
  if (inline !== "|") {
    return { value: inline, next: index + 1 };
  }
  const block = [];
  let next = index + 1;
  while (next < lines.length && (lines[next].trim() === "" || indentOf(lines[next]) > keyIndent)) {
    block.push(lines[next]);
    next += 1;
  }
  // Strip the block's own indentation and keep each line's relative indent.
  const indents = block.filter((line) => line.trim() !== "").map(indentOf);
  const base = indents.length === 0 ? 0 : Math.min(...indents);
  // A `|` block keeps every character after the indentation, trailing
  // whitespace included; only trailing empty lines are clipped.
  const content = block.map((line) => line.slice(base));
  while (content.length > 0 && content.at(-1).trim() === "") {
    content.pop();
  }
  return { value: content.join("\n"), next };
}

/** Parses a job into its own keys and its steps, each a plain object. */
export function parseJob(workflow, name) {
  const lines = jobLines(workflow, name);
  const job = { keys: {}, steps: [] };
  let index = 0;
  let step;
  let stepKey;
  while (index < lines.length) {
    const line = lines[index];
    if (isBlank(line)) {
      index += 1;
      continue;
    }
    const indent = indentOf(line);
    let text = line.trim();
    if (indent === STEP_INDENT && text.startsWith("- ")) {
      step = {};
      job.steps.push(step);
      text = text.slice(2);
    } else if (indent === JOB_KEY_INDENT) {
      step = undefined;
    }
    const keyIndent = indent === STEP_INDENT ? STEP_KEY_INDENT : indent;
    const [key, inline] = keyValue(text, `in job ${name}`);
    const { value, next } = readValue(lines, index, keyIndent, inline);
    if (step && keyIndent === STEP_KEY_INDENT) {
      step[key] = value;
      stepKey = key;
      index = next;
      continue;
    }
    if (step && keyIndent === STEP_MAP_INDENT) {
      // One level of a step's map (`env:`, `with:`) as `env.NAME`.
      step[`${stepKey}.${key}`] = value;
    }
    if (keyIndent === JOB_KEY_INDENT) {
      assert.equal(job.keys[key], undefined, `job ${name} sets the key ${key} twice`);
      job.keys[key] = value;
    }
    index = next;
  }
  return job;
}

/**
 * Fails unless job `name` runs `command` as the whole `run` of one step that
 * neither the job nor the step can disable, let fail silently, or hand to a
 * shell other than the runner's default. `allowedIf` is the one `if` the job may
 * carry (the plan's `heavy` condition, E5); the aggregate decides what a skip
 * means, and a job named here must also need the job that publishes the output.
 */
export function assertRequiredStep(workflow, name, command, { allowedIf, part } = {}) {
  const job = parseJob(workflow, name);
  // The runner's default shell runs `run` as a script; any override could ignore it.
  assert.ok(!rootKeys(workflow).includes("defaults"), "the workflow must use the default shell: it sets defaults");
  assert.equal(job.keys.defaults, undefined, `job ${name} must use the default shell: it sets defaults`);
  assert.equal(job.keys.if, allowedIf, `job ${name} must ${allowedIf === undefined ? "not set if" : `set if to exactly: ${allowedIf}`}`);
  assert.equal(job.keys["continue-on-error"], undefined, `job ${name} must not set continue-on-error`);
  if (allowedIf !== undefined) {
    assert.ok(jobNeeds(workflow, name).includes("plan"), `job ${name} must need plan, which publishes the condition it reads`);
  }
  const steps = job.steps.filter((step) => step.run === command);
  assert.equal(steps.length, 1, `job ${name} must run \`${command}\` in exactly one step`);
  if (part !== undefined) {
    assert.equal(steps[0].if, "matrix.part == '" + part + "'", "unexpected matrix condition for " + command);
  }
  for (const key of [...(part === undefined ? ["if"] : []), "continue-on-error", "shell"]) {
    assert.equal(steps[0][key], undefined, `the step running \`${command}\` must not set ${key}`);
  }
}

/** Returns the aggregate's step, after checking nothing can skip, tolerate or re-shell it. */
function aggregateStep(workflow, name, stepName) {
  const job = parseJob(workflow, name);
  assert.equal(job.keys.if, "always()", `job ${name} must run with if: always()`);
  assert.equal(job.keys["continue-on-error"], undefined, `job ${name} must not set continue-on-error`);
  assert.ok(!rootKeys(workflow).includes("defaults"), "the workflow must use the default shell: it sets defaults");
  assert.equal(job.keys.defaults, undefined, `job ${name} must use the default shell: it sets defaults`);
  const steps = job.steps.filter((step) => step.name === stepName);
  assert.equal(steps.length, 1, `job ${name} must have one step named ${stepName}`);
  for (const key of ["if", "continue-on-error", "shell"]) {
    assert.equal(steps[0][key], undefined, `the ${stepName} step must not set ${key}`);
  }
  return steps[0];
}

/**
 * Runs the aggregate step's script exactly as the runner's default shell would,
 * with each `${{ needs.JOB.result }}` in its environment set from `results`
 * (`success` for any job not named) and each `${{ needs.JOB.outputs.NAME }}` set
 * from `outputs["JOB.NAME"]` (`true` when not named), and returns the exit status.
 */
export function runAggregateStep(workflow, name, stepName, results, outputs = {}) {
  const step = aggregateStep(workflow, name, stepName);
  assert.ok(!step.run.includes("${{"), `the ${stepName} script must read results only from its environment`);
  const directory = mkdtempSync(path.join(os.tmpdir(), "jedit-aggregate-"));
  try {
    const script = path.join(directory, "step.sh");
    writeFileSync(script, `${step.run}\n`);
    const env = { PATH: process.env.PATH, GITHUB_STEP_SUMMARY: path.join(directory, "summary.md") };
    for (const [key, value] of Object.entries(step)) {
      if (!key.startsWith("env.")) {
        continue;
      }
      const need = /^\$\{\{ needs\.([A-Za-z0-9_-]+)\.result \}\}$/.exec(value);
      const output = /^\$\{\{ needs\.([A-Za-z0-9_-]+)\.outputs\.([A-Za-z0-9_-]+) \}\}$/.exec(value);
      assert.ok(need || output, `the ${stepName} step environment may hold only needs results and outputs: ${key}`);
      env[key.slice("env.".length)] = need ? (results[need[1]] ?? "success") : (outputs[`${output[1]}.${output[2]}`] ?? "true");
    }
    // GitHub Actions runs a step with no `shell` on Linux as `bash -e {0}`
    // (workflow syntax reference, jobs.<job_id>.steps[*].shell, "unspecified
    // on non-Windows platforms"); `--noprofile --norc -eo pipefail` applies
    // only when `shell: bash` is written out.
    const result = spawnSync("bash", ["-e", script], { env, encoding: "utf8" });
    assert.equal(result.error, undefined, result.error?.message);
    return result.status;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

/**
 * Fails unless the aggregate step exits zero when every job succeeds and
 * non-zero when any job in `required` fails: checked by running it.
 */
export function assertAggregatePropagates(workflow, name, stepName, required, skippable = []) {
  assert.equal(runAggregateStep(workflow, name, stepName, {}), 0, `the ${stepName} step must pass when every job succeeds`);
  for (const need of required) {
    const status = runAggregateStep(workflow, name, stepName, { [need]: "failure" });
    assert.ok(Number.isInteger(status) && status !== 0, `the ${stepName} step must fail when ${need} fails`);
  }
  assertSkipRules(workflow, name, stepName, required, skippable);
}

const HEAVY_OUTPUT = "plan.heavy";

function assertFails(status, message) {
  assert.ok(Number.isInteger(status) && status !== 0, message);
}

/**
 * Fails unless a job in `skippable` may be skipped only while the plan's `heavy`
 * output is exactly `false`, and every other required job must succeed whatever
 * the plan says: checked by running the step with each combination (E5: faster,
 * not lighter).
 */
function assertSkipRules(workflow, name, stepName, required, skippable) {
  const run = (results, heavy) => runAggregateStep(workflow, name, stepName, results, { [HEAVY_OUTPUT]: heavy });
  const allSkipped = Object.fromEntries(skippable.map((need) => [need, "skipped"]));
  if (skippable.length > 0) {
    assert.equal(run(allSkipped, "false"), 0, `the ${stepName} step must pass when the plan skips ${skippable.join(", ")}`);
  }
  for (const need of skippable) {
    for (const heavy of ["true", "", "TRUE", "1", "False", "false "]) {
      assertFails(run({ [need]: "skipped" }, heavy), `the ${stepName} step must fail when ${need} is skipped while heavy is ${JSON.stringify(heavy)}`);
    }
    for (const result of ["failure", "cancelled"]) {
      assertFails(run({ [need]: result }, "false"), `the ${stepName} step must fail when ${need} is ${result}, even when heavy is false`);
      assertFails(run({ [need]: result }, "true"), `the ${stepName} step must fail when ${need} is ${result}`);
    }
  }
  const mustSucceed = required.filter((need) => !skippable.includes(need));
  for (const need of mustSucceed) {
    assertFails(run({ ...allSkipped, [need]: "skipped" }, "false"), `the ${stepName} step must fail when ${need} is skipped, even when heavy is false`);
  }
}
