import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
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

function run(steps, flags = [], bound = limits) {
  const root = mkdtempSync(path.join(tmpdir(), 'echo-trial-evidence-'));
  const child = spawnSync(process.execPath, [runner, ...flags], {
    env: { ...process.env, TRIAL_EVIDENCE_DIR: root },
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

test.skip('portable selection stops before importing through a different executor', () => {
  const { outputs, evidence } = run([initial, edit]);
  assert.deepEqual(outputs, [{ tag: 'Unsupported' }]);
  assert.equal(evidence[0].reason, 'portable-lowering-unavailable');
  assert.equal(evidence[0].requests, 0);
});

test.skip('unsupported limits prevent native intake', () => {
  const result = run([initial], compatibility, { ...limits, document: limits.document + 1 });
  assert.deepEqual(result.outputs, [{ tag: 'Unsupported' }]);
  assert.equal(result.evidence[0].requests, 0);
});

// RFC 0002 section 9.1. Hand-authored byte answers are independent of both adapters.
test.skip('native readback preserves both heads across a filesystem restart', () => {
  const before = { op: 'read', basis: 0, start: 0, end: 11 };
  const { outputs, evidence } = run([initial, edit, before, { op: 'restart' }, read], compatibility);
  assert.deepEqual(outputs.map((item) => item.tag), ['Imported', 'Applied', 'Complete', 'Ready', 'Complete']);
  const [first, next, history, , current] = outputs;
  assert.notEqual(first.revision, next.revision);
  assert.notEqual(first.decision, next.decision);
  assert.deepEqual(history, { tag: 'Complete', revision: first.revision, hex: initial.hex });
  assert.deepEqual(current, { tag: 'Complete', revision: next.revision, hex: '68656c6c6f204a696d' });
  assert.equal(next.decision, evidence[1].response.receiptId);
  assert.equal(next.revision, evidence[4].response.basisHeadId);
  assert.equal(evidence[4].response.text, 'hello Jim');
});

test.skip('a host stale refusal without a witnessed decision ends the compatibility trace', () => {
  const stale = { ...edit, who: 'agent', id: 'loser', hex: '4465736b' };
  const { outputs, evidence } = run([initial, edit, stale, read], compatibility);
  assert.deepEqual(outputs.map((item) => item.tag), ['Imported', 'Applied', 'Unsupported']);
  assert.equal(evidence[2].response.code, 'stale-basis');
  assert.deepEqual(outputs[2], { tag: 'Unsupported' });
});

test.skip('an unsupported invocation cannot escape through the compatibility host', () => {
  for (const request of [{ ...initial, who: 'agent' }, { ...initial, scope: 'other' },
    { ...initial, release: 'L2' }, { ...initial, hex: 'c0af' }, { ...initial, lawDigest: 'wrong' }]) {
    const { outputs, evidence } = run([request], compatibility);
    assert.deepEqual(outputs, [{ tag: 'Unsupported' }]);
    assert.equal(evidence[0].requests, 0);
  }
});

test.skip('repeating an invocation cannot create a fresh compatibility write', () => {
  const { outputs, evidence } = run([initial, edit, edit], compatibility);
  assert.deepEqual(outputs.map((item) => item.tag), ['Imported', 'Applied', 'Unsupported']);
  assert.equal(evidence[2].requests, 0);
});
