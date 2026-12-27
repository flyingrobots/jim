import { spawn } from 'node:child_process';
import { performance } from 'node:perf_hooks';

import { runPool } from './local-pool.ts';
import { TEST_SHARD_NAMES } from './test-shards.mjs';

const RUNNER = 'scripts/ci/run-shard.mjs';
const FAILURE = 1;
const SUCCESS = 0;
// CI sidecars are per job. Concurrent local children must never share one.
const { JIM_SHARD_FILE, GITHUB_STEP_SUMMARY, ...environment } = process.env;

function runShard(name: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [RUNNER, name], {
      env: { ...environment, JEDIT_DIST_PREBUILT: '1' },
      stdio: 'inherit',
    });
    child.once('error', (error) => {
      console.error(name, error.message);
      resolve(false);
    });
    child.once('close', (status) => resolve(status === SUCCESS));
  });
}

const results: string[] = [];
await runPool(TEST_SHARD_NAMES, async (name) => {
  const start = performance.now();
  const passed = await runShard(name);
  const duration = Math.round(performance.now() - start);
  results.push(`${passed ? 'PASS' : 'FAIL'} ${name} ${duration}ms`);
  if (!passed) process.exitCode = FAILURE;
});
console.log(results.join('\n'));
