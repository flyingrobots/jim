// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

// Pins the rope ReplaceRange's static bound under its declared budget, and
// that budget under Echo's authored-effect ceilings (#465).
// Usage: ECHO_REPO=<pinned Echo> node edict/replace-range/tests/rope-static-bound.mjs <compiler binary>
import { spawnSync } from 'node:child_process';
import { verifyBasisRead } from './basis-read.mts';
import { verifyOperation } from "./operation-lock.mts";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TESTS = path.dirname(fileURLToPath(import.meta.url));
const ROPE = path.join(TESTS, '..', 'rope');
const ADAPTER_BUDGET = 'jedit.text@2.replaceRangeBudget';
// A budget below the bound on both dimensions, but above every per-loop check,
// so the compiler reports the whole-program shared-read work.
const PROBE_BUDGET = 1000;
const WORK = /shared-read Core work steps=(\d+), allocatedBytes=(\d+) exceeds operation budget/;

/** Reads Echo's named ceilings from the pinned checkout's warp-core source. */
export function echoCeilings(echo) {
  const source = readFileSync(path.join(echo, 'crates/warp-core/src/edict_effects.rs'), 'utf8');
  const steps = /pub const EFFECT_STEP_CEILING_V1: u64 = 1 << (\d+);/.exec(source);
  const bytes = /pub const EFFECT_ALLOCATION_CEILING_V1: u64 = (\d+) \* 1024 \* 1024;/.exec(source);
  if (!steps || !bytes) throw new Error('Echo checkout does not define the v1 effect ceilings');
  return { steps: 2 ** Number(steps[1]), allocatedBytes: Number(bytes[1]) * 1024 * 1024 };
}

/** The declared budget, from the committed rope lawpack: adapter budget and Echo configuration. */
export function declaredBudget(lawpack) {
  const adapter = lawpack.lawpack.targetAdapters[0];
  const budget = adapter.budgets[ADAPTER_BUDGET];
  const config = lawpack.lawpack.localResources.find((resource) => resource.name === 'echo-config').value;
  return {
    steps: budget.maxSteps, allocatedBytes: budget.maxAllocatedBytes,
    configSteps: config.budgetCeiling.steps, configAllocatedBytes: config.maxAllocatedBytes,
  };
}

/** Each violated inequality, naming its dimension. Empty when bound ≤ budget ≤ ceilings. */
export function budgetFindings(bound, budget, ceilings) {
  const findings = [];
  const check = (name, low, high, lowName, highName) => {
    if (!(Number.isSafeInteger(low) && Number.isSafeInteger(high) && low <= high)) {
      findings.push(`${name}: ${lowName} ${low} exceeds ${highName} ${high}`);
    }
  };
  check('steps', bound.steps, budget.steps, 'static bound', 'declared budget');
  check('allocatedBytes', bound.allocatedBytes, budget.allocatedBytes, 'static bound', 'declared budget');
  check('steps', bound.steps, budget.configSteps, 'static bound', 'echo-config budgetCeiling.steps');
  check('allocatedBytes', bound.allocatedBytes, budget.configAllocatedBytes, 'static bound', 'echo-config maxAllocatedBytes');
  check('steps', budget.steps, ceilings.steps, 'declared budget', 'EFFECT_STEP_CEILING_V1');
  check('allocatedBytes', budget.allocatedBytes, ceilings.allocatedBytes, 'declared budget', 'EFFECT_ALLOCATION_CEILING_V1');
  check('steps', budget.configSteps, ceilings.steps, 'echo-config budgetCeiling.steps', 'EFFECT_STEP_CEILING_V1');
  check('allocatedBytes', budget.configAllocatedBytes, ceilings.allocatedBytes,
    'echo-config maxAllocatedBytes', 'EFFECT_ALLOCATION_CEILING_V1');
  return findings;
}

/** Parses the compiler's whole-program shared-read work from its JSONL output. */
export function parseStaticBound(output) {
  const match = WORK.exec(output);
  return match ? { steps: Number(match[1]), allocatedBytes: Number(match[2]) } : null;
}

const settings = (field, manifest = `edict.${field}.json`) => `${JSON.stringify({ schema: 'edict.compiler.settings/v1', type: 'compilerSettings',
  operation: 'build', [field]: manifest })}\n`;

function run(compiler, cwd, field, manifest) {
  const result = spawnSync(compiler, [], { cwd, input: settings(field, manifest), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

/** A build compiled only when the compiler exits 0 and its last status event is ok with no errors. */
export function compiledOk({ status, output }) {
  if (status !== 0) return false;
  const events = output.split('\n').filter((line) => line.startsWith('{')).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  });
  if (events.some((event) => event === null || event.severity === 'error')) return false;
  const last = events.filter((event) => event.type === 'status').at(-1);
  return last !== undefined && last.status === 'ok' && last.errors === 0 && last.exitCode === 0;
}

function prepareRope(scratch, echo) {
  const rope = path.join(scratch, 'rope');
  cpSync(ROPE, rope, { recursive: true, filter: (source) => !source.includes(`${path.sep}.build`) });
  cpSync(path.join(echo, 'schemas/edict-provider/package/v1'), path.join(rope, '.build/echo-provider'), { recursive: true });
  return rope;
}

export function rebuildOperation(compiler, echo) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'rope-relock-'));
  try {
    const rope = prepareRope(scratch, echo);
    const result = run(compiler, rope, 'application');
    if (!compiledOk(result)) throw new Error('rope application build failed: ' + result.output);
    return readFileSync(path.join(rope, '.build/application/executable-operation-package.cbor'));
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/**
 * Builds the committed rope application with the pinned compiler: once at the
 * probe budget to read the whole-program static bound (core-cost v2), and
 * once as committed, which must compile.
 */
export async function measureStaticBound(compiler, echo) {
  const scratch = mkdtempSync(path.join(tmpdir(), 'rope-static-bound-'));
  try {
    const rope = prepareRope(scratch, echo);
    const basis = run(compiler, rope, 'application', 'probe.application.json');
    if (!compiledOk(basis)) throw new Error(`basis-read build failed:\n${basis.output}`);
    verifyBasisRead(rope);
    const committed = run(compiler, rope, 'application');
    if (compiledOk(committed)) {
      verifyOperation(readFileSync(path.join(rope, ".build/application/executable-operation-package.cbor")));
    }
    const lawpack = JSON.parse(readFileSync(path.join(rope, 'edict.lawpack.json'), 'utf8'));
    lawpack.lawpack.targetAdapters[0].budgets[ADAPTER_BUDGET].maxSteps = PROBE_BUDGET;
    lawpack.lawpack.targetAdapters[0].budgets[ADAPTER_BUDGET].maxAllocatedBytes = PROBE_BUDGET;
    writeFileSync(path.join(rope, 'edict.lawpack.json'), `${JSON.stringify(lawpack, null, 2)}\n`);
    const lawpackBuild = run(compiler, rope, 'lawpack');
    if (!compiledOk(lawpackBuild)) throw new Error(`probe lawpack build failed:\n${lawpackBuild.output}`);
    const { writePinnedRopeSources } = await import('./rope-modules.mjs');
    writePinnedRopeSources(path.join(rope, 'src'));
    const probe = run(compiler, rope, 'application');
    const bound = parseStaticBound(probe.output);
    if (bound === null) throw new Error(`compiler reported no shared-read work:\n${probe.output}`);
    return { bound, committedCompiles: compiledOk(committed), committed: committed.output };
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

/** Rebuild each observer package in isolation and verify the Rust fixture. */
export async function checkObservers(compiler, echo) {
  const { verifyObservers } = await import('../../observer/build.mts');
  verifyObservers(echo, compileObserver(compiler));
}

export function compileObserver(compiler) {
  return (cwd, field) => {
    const result = run(compiler, cwd, field);
    if (!compiledOk(result)) throw new Error(`observer ${field} build failed:\n${result.output}`);
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const compiler = process.argv[2];
  const echo = process.env.ECHO_REPO;
  if (!compiler || !echo) throw new Error('usage: ECHO_REPO=<echo> rope-static-bound.mjs <compiler binary>');
  const lawpack = JSON.parse(readFileSync(path.join(ROPE, 'edict.lawpack.json'), 'utf8'));
  const budget = declaredBudget(lawpack);
  const ceilings = echoCeilings(echo);
  const { bound, committedCompiles, committed } = await measureStaticBound(path.resolve(compiler), echo);
  console.log(JSON.stringify({ bound, budget, ceilings }));
  const findings = budgetFindings(bound, budget, ceilings);
  if (!committedCompiles) findings.push(`committed rope application does not compile:\n${committed.slice(-2000)}`);
  if (findings.length > 0) {
    console.error(findings.join('\n'));
    process.exit(1);
  }
  await checkObservers(path.resolve(compiler), echo);
}
