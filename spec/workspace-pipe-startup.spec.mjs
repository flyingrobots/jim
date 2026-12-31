import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import test from 'node:test';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';

const STARTUP_TIMEOUT_MS = 15000;
const CLI = join(REPO_ROOT, 'dist', 'main.js');
const missingHost = join(REPO_ROOT, 'missing-jim-host-binary-937');

for (const noColor of [false, true]) {
  test(`redirected workspace settles without a built host (NO_COLOR=${noColor})`, async () => {
    await ensureDistBuilt();
    const env = { ...process.env, JEDIT_ECHO_HOST_BIN: missingHost };
    if (noColor) env.NO_COLOR = '1';
    else delete env.NO_COLOR;
    const result = spawnSync(process.execPath, [CLI], {
      cwd: REPO_ROOT,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: STARTUP_TIMEOUT_MS,
      killSignal: 'SIGKILL',
      encoding: 'utf8',
    });
    assert.ifError(result.error);
    assert.equal(result.signal, null);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stderr, /unsettled top-level await/i);
    assert.match(result.stdout.replaceAll(/\x1b\[[\d;]*m/g, ''), /jim/i);
    if (noColor) assert.doesNotMatch(result.stdout, /\x1b\[[\d;]*m/);
  });
}
