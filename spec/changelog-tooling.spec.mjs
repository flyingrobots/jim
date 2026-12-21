import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import test from 'node:test';

// Run the proposed tooling in ordinary CI. The attribution gate only uses trusted validators.
const suites = new URL('../scripts/tests/', import.meta.url);
const files = readdirSync(suites).filter(name => /^changelog_\w+_test\.py$/.test(name));

test('both sides of the changelog cutover have required suites', () => {
  assert.ok(files.includes('changelog_fragments_test.py'));
  assert.ok(files.includes('changelog_legacy_test.py'));
});

for (const file of files) {
  test('changelog tooling passes ' + file, () => {
    const result = spawnSync('python3', ['-B', '-Es', '-m', 'unittest', file], {
      cwd: suites,
      env: { PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8',
      timeout: 120_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stderr, /Ran [1-9]\d* tests? in /);
  });
}
