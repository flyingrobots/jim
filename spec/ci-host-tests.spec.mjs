import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { HOST_TEST_PARTS, hostTestCommands, hostTestTargets } from '../scripts/ci/host-tests.mjs';

const WORKFLOW = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const WHOLE_CRATE = Object.freeze(['--lib', '--bins', '--examples', '--doc']);

function selections(targets) {
  return HOST_TEST_PARTS.flatMap((part) => hostTestCommands(part, targets).flat());
}

test('the parts run every host test target exactly once', () => {
  const targets = hostTestTargets();
  assert.ok(targets.length > 0);
  const selected = selections(targets);
  assert.deepEqual(selected.filter((name) => targets.includes(name)).sort(), targets);
  for (const flag of WHOLE_CRATE) assert.equal(selected.filter((name) => name === flag).length, 1, flag);
});

test('a new test file runs without being listed anywhere', () => {
  assert.ok(selections(['brand_new']).includes('brand_new'));
});

test('every part has something to run', () => {
  for (const part of HOST_TEST_PARTS) for (const command of hostTestCommands(part)) assert.ok(command.length > 0, part);
});

test('an unknown part is refused', () => {
  assert.throws(() => hostTestCommands('missing'), /unknown host test part: missing/u);
});

test('CI runs every part', () => {
  assert.ok(WORKFLOW.includes(`        part: [${HOST_TEST_PARTS.join(', ')}]\n`));
});
