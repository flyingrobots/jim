import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
const suites = ['edict/bounded-read/tests/package-chain.spec.mjs', 'edict/replace-range/tests/proof-harness.spec.mjs'];

function registered(path, partition) {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  delete env.JIM_PROOF_PART;
  if (partition) env.JIM_PROOF_PART = partition;
  const result = spawnSync(process.execPath, ['--import', './tests/support/registered-cases.mts', path], {
    encoding: 'utf8', env,
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim().split('\n').filter(Boolean).sort();
}

for (const suite of suites) {
  test('parallel registrations cover the entire suite exactly once: ' + suite, () => {
    const all = registered(suite);
    assert.ok(all.length >= 13);
    const groups = ['base', 'second', 'third', 'fourth'].map(part => registered(suite, part));
    assert.ok(groups.every(group => group.length > 0));
    assert.deepEqual(groups.flat().sort(), all);
  });
}

test('only PR runs supersede the previous CI run for the same pull request', () => {
  assert.match(workflow, /group: jim-ci-\$\{\{ github.event.pull_request.number \|\| github.run_id \}\}/u);
  assert.match(workflow, /cancel-in-progress: \$\{\{ github.event_name == 'pull_request' \}\}/u);
});

test('an invalid matrix value fails before test selection', () => {
  const result = spawnSync(process.execPath, ['edict/replace-range/tests/proof-part.mts'], {
    encoding: 'utf8', env: { ...process.env, JIM_PROOF_PART: 'missing' },
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Invalid JIM_PROOF_PART/u);
});

test('the workflow and its toolchain agree before the expensive jobs start', async () => {
  const { createHash } = await import('node:crypto');
  const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
  const tool = 'edict/replace-range/edict.toolchain-lock.json';
  const pins = JSON.parse(readFileSync(tool, 'utf8'));
  for (const file of pins.validation.files) assert.equal(hash(file.path), file.sha256, file.path);
  for (const pkg of ['replace-range', 'replace-range/rope']) {
    const lock = JSON.parse(readFileSync('edict/' + pkg + '/edict.build-lock.json', 'utf8'));
    assert.equal(lock.toolchainLockSha256, hash(tool), pkg);
  }
});
