import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync } from 'node:fs';
import test from 'node:test';

// Run proposed tooling only in ordinary CI. The attribution gate uses trusted validators.
const suites = new URL('../scripts/tests/', import.meta.url);
const files = readdirSync(suites).filter(name => /^changelog_\w+_test\.ts$/.test(name));

test('fragment, archive and Markdown suites are required', () => {
  for (const suite of ['fragments', 'legacy', 'sections']) {
    assert.ok(files.includes('changelog_' + suite + '_test.ts'), suite);
  }
});

for (const file of files) {
  test('changelog tooling passes ' + file, () => {
    // Run directly so an empty file cannot count as a successful file-level test.
    const result = spawnSync(process.execPath, ['--test-reporter=tap', file], {
      cwd: suites,
      env: { PATH: process.env.PATH, TMPDIR: process.env.TMPDIR, GIT_CONFIG_NOSYSTEM: '1' },
      encoding: 'utf8',
      timeout: 120_000,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.match(result.stdout, /^# pass [1-9]\d*$/m);
  });
}
