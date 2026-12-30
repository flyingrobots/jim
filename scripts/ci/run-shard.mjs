#!/usr/bin/env node
import { REPO_ROOT } from './repo-root.mjs';
import { appendFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { performance } from 'node:perf_hooks';

import { repositoryShardProblems } from './shard-partition.mjs';
import { assertKnownShard, specsForShard, TEST_SHARDS } from './test-shards.mjs';

const LIST_FLAG = '--list';
const GITHUB_STEP_SUMMARY_ENV = 'GITHUB_STEP_SUMMARY';
const TEST_CONCURRENCY_FLAG = '--test-concurrency=';
const SERIAL = '1';
const TEST_FLAG = '--test';
const shardName = process.argv[2];

if (shardName === LIST_FLAG) {
  process.stdout.write('use scripts/ci/verify-test-shards.mjs for shard inventory\n');
  process.exit(0);
}

if (shardName == null) {
  process.stderr.write('usage: node scripts/ci/run-shard.mjs <shard-name>\n');
  process.exit(1);
}

assertKnownShard(shardName);

// A shard runs only when the shards partition the discovered specs (#517).
const shardProblems = repositoryShardProblems();
if (shardProblems.length > 0) {
  for (const problem of shardProblems) process.stderr.write(`${problem}\n`);
  process.exit(1);
}

// CI passes the specs its plan selected (JSON, `[...]`) and how many files may run at once.
const { JIM_SHARD_FILE, JIM_SELECTED_SPECS, JIM_TEST_CONCURRENCY = SERIAL, ...testEnvironment } = process.env;
const selected = JIM_SELECTED_SPECS ? new Set(JSON.parse(JIM_SELECTED_SPECS)) : undefined;
const specs = specsForShard(shardName).filter((spec) => selected?.has(spec) ?? true);
if (specs.length === 0) {
  process.stderr.write(`test shard has no specs to run: ${shardName}\n`);
  process.exit(1);
}

// Keep the original TAP stream. The sidecar consumes only typed test events.
const timed = shardName === TEST_SHARDS.CycleProofs;
const reporters = timed || JIM_SHARD_FILE ? [
  '--test-reporter=tap', '--test-reporter-destination=stdout',
] : [];
if (JIM_SHARD_FILE) {
  reporters.push('--test-reporter=./scripts/ci/authority-reporter.ts', '--test-reporter-destination=' + JIM_SHARD_FILE);
}
if (timed) {
  reporters.push('--test-reporter=./scripts/ci/file-timing.ts', '--test-reporter-destination=stderr');
}
const startedAt = performance.now();
const result = spawnSync(process.execPath, [TEST_FLAG, TEST_CONCURRENCY_FLAG + JIM_TEST_CONCURRENCY, ...reporters, ...specs], {
  cwd: REPO_ROOT,
  env: { ...testEnvironment, JIM_SHARD_EVIDENCE: shardName },
  stdio: 'inherit',
});
const durationMs = Math.round(performance.now() - startedAt);
writeSummary(shardName, specs, durationMs, result.status ?? 1);
process.exit(result.status ?? 1);

function writeSummary(name, shardSpecs, duration, status) {
  const body = [
    `### Test shard: ${name}`,
    '',
    `Status: ${status === 0 ? 'passed' : 'failed'}`,
    `Duration: ${duration}ms`,
    `Specs: ${String(shardSpecs.length)}`,
    '',
  ].join('\n');
  const summaryPath = process.env[GITHUB_STEP_SUMMARY_ENV];
  if (summaryPath == null) {
    return;
  }
  appendFileSync(summaryPath, `${body}\n`);
}
