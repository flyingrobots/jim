import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('./run.mjs', import.meta.url));
const profile = 'jedit.text.trial/1';
const limits = { document: 64, replacement: 16, history: 64, window: 16, work: 4096 };
const initial = { op: 'import', id: 'initial', hex: '68656c6c6f20776f726c64' };
const edit = { op: 'edit', id: 'change', basis: 0, start: 6, end: 11, hex: '4a696d' };
const read = { op: 'read', basis: 1, start: 0, end: 9 };
const compatibility = ['--compatibility'];

function run(steps, flags = [], bound = limits, env = {}) {
  const root = mkdtempSync(path.join(tmpdir(), 'echo-trial-evidence-'));
  try {
    return invoke(root, steps, flags, bound, env);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function invoke(root, steps, flags, bound, env) {
  const child = spawnSync(process.execPath, [runner, ...flags], {
    env: { ...env, TRIAL_EVIDENCE_DIR: root },
    encoding: 'utf8',
    input: JSON.stringify({ profile, limits: bound, steps }) + '\n',
    timeout: 30000,
  });
  assert.equal(child.status, 0, child.stderr);
  const result = JSON.parse(child.stdout);
  const evidence = result.steps.map((step) => {
    assert.deepEqual(Object.keys(step).sort(), ['cost', 'evidence', 'public']);
    assert.ok(Number.isSafeInteger(step.cost) && step.cost >= 0);
    assert.match(step.evidence, /^[a-z0-9.-]+\.json$/);
    return JSON.parse(readFileSync(path.join(root, step.evidence), 'utf8'));
  });
  return { evidence, outputs: result.steps.map((step) => step.public) };
}

test('portable selection stops before importing through a different executor', () => {
  const { outputs, evidence } = run([initial, edit]);
  assert.deepEqual(outputs, [{ tag: 'Unsupported' }]);
  assert.equal(evidence[0].reason, 'portable-lowering-unavailable');
  assert.equal(evidence[0].requests, 0);
});

test('unsupported limits prevent native intake', () => {
  const result = run([initial], compatibility, { ...limits, document: limits.document + 1 });
  assert.deepEqual(result.outputs, [{ tag: 'Unsupported' }]);
  assert.equal(result.evidence[0].requests, 0);
});

test('the retired compatibility flag never starts a host or submits edits', () => {
  const result = run([initial, edit, edit, { op: 'restart' }, read], compatibility);
  assert.deepEqual(result.outputs, [{ tag: 'Unsupported' }]);
  assert.deepEqual(result.evidence, [{ profile, reason: 'portable-lowering-unavailable', requests: 0 }]);
});

test('an unsupported invocation cannot escape through the compatibility host', () => {
  for (const request of [{ ...initial, who: 'agent' }, { ...initial, scope: 'other' },
    { ...initial, release: 'L2' }, { ...initial, hex: 'c0af' }, { ...initial, lawDigest: 'wrong' }]) {
    const { outputs, evidence } = run([request], compatibility);
    assert.deepEqual(outputs, [{ tag: 'Unsupported' }]);
    assert.equal(evidence[0].requests, 0);
  }
});

const build = fileURLToPath(new URL('../portable-build/', import.meta.url));
const lock = JSON.parse(readFileSync(path.join(build, 'portable.lock.json')));
const selected = {
  TRIAL_PORTABLE_DIGEST: lock.digest,
  TRIAL_RECIPE: path.join(build, 'operation.json'),
  TRIAL_RECIPE_SHA256: lock.artifacts['operation.json'].slice('sha256:'.length),
};

test('the journal release reports the missing atomic Echo binding before import', () => {
  const { outputs, evidence } = run([initial, edit], [], limits, selected);
  assert.deepEqual(outputs, [{ tag: 'Unsupported' }]);
  assert.deepEqual(evidence, [{
    profile, reason: 'missing-live-authority-head-and-verdict-settlement', requests: 0,
    portable: lock.digest, core: lock.artifacts['core.cbor'], executable: null,
  }]);
});

test('another portable release cannot reuse the journal recipe', () => {
  const env = { ...selected, TRIAL_PORTABLE_DIGEST: lock.artifacts['operation.json'] };
  const { evidence } = run([initial, edit], [], limits, env);
  assert.deepEqual(evidence, [{ profile, reason: 'portable-release-mismatch', requests: 0 }]);
});

test('substituted recipe bytes cannot identify the checked edit', () => {
  const env = { ...selected, TRIAL_RECIPE: path.join(build, 'shape.json') };
  const { evidence } = run([initial, edit], [], limits, env);
  assert.deepEqual(evidence, [{ profile, reason: 'portable-artifact-mismatch', requests: 0 }]);
});

test('the recipe alone cannot stand in for the retained Core', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'echo-substitution-'));
  try {
    const operation = path.join(root, 'operation.json');
    copyFileSync(selected.TRIAL_RECIPE, operation);
    copyFileSync(operation, path.join(root, 'core.cbor'));
    const env = { ...selected, TRIAL_RECIPE: operation };
    const { evidence } = run([initial, edit], [], limits, env);
    assert.deepEqual(evidence, [{ profile, reason: 'portable-artifact-mismatch', requests: 0 }]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
