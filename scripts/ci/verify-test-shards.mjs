#!/usr/bin/env node
import { repositoryShardProblems } from './shard-partition.mjs';
import { TEST_SHARD_NAMES, specsByShard } from './test-shards.mjs';

const grouped = specsByShard();
let assigned = 0;
for (const shardName of TEST_SHARD_NAMES) {
  const count = (grouped.get(shardName) ?? []).length;
  assigned += count;
  process.stdout.write(`${shardName}: ${count}\n`);
}

const problems = repositoryShardProblems();
for (const problem of problems) process.stderr.write(`${problem}\n`);
if (problems.length > 0) {
  process.exitCode = 1;
} else {
  process.stdout.write(`test shard coverage ok: ${assigned} specs\n`);
}
