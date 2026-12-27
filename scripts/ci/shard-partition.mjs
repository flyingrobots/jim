// Whether a shard assignment is a complete unique partition of the discovered
// specs into non-empty known shards (#517).
import { REPO_ROOT } from './repo-root.mjs';
import { TEST_SHARD_NAMES, discoverSpecFiles, specsByShard } from './test-shards.mjs';

/**
 * The problems with `grouped` (shard name -> specs) as a partition of
 * `discovered` into the shards `shardNames`: an empty or unknown shard, a
 * spec assigned more than once, an assigned spec that was not discovered,
 * and a discovered spec assigned to no shard. Empty when it is a partition.
 */
export function shardPartitionProblems(discovered, shardNames, grouped) {
  const problems = [];
  const seen = new Set();
  const repeated = new Set();
  const known = new Set(discovered);
  for (const shardName of shardNames) {
    if ((grouped.get(shardName) ?? []).length === 0) problems.push(`empty test shard: ${shardName}`);
  }
  for (const [shardName, specs] of grouped) {
    if (!shardNames.includes(shardName)) problems.push(`unknown test shard: ${shardName}`);
    for (const spec of specs) {
      if (seen.has(spec)) repeated.add(spec);
      seen.add(spec);
      if (!known.has(spec)) problems.push(`assigned spec was not discovered: ${spec}`);
    }
  }
  for (const spec of repeated) problems.push(`spec assigned more than once: ${spec}`);
  for (const spec of discovered) {
    if (!seen.has(spec)) problems.push(`spec assigned to no shard: ${spec}`);
  }
  return problems;
}

/** The partition problems of the repository's own shards under `rootDirectory`. */
export function repositoryShardProblems(rootDirectory = REPO_ROOT) {
  return shardPartitionProblems(discoverSpecFiles(rootDirectory), TEST_SHARD_NAMES, specsByShard(rootDirectory));
}
