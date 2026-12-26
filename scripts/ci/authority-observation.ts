import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { TEST_SHARDS, TEST_SHARD_NAMES } from './test-shards.mjs';

export const NATIVE = 'native';
const NATIVE_WITNESS = 'native-echo-text-witness';
export const HOST_SPEC = 'spec/jedit-echo-host-witness.spec.mjs';
export const HOST_TESTS = [
  'Echo host witness proves authored ReplaceRange through tick_once, checkpoint and bounded reading',
  'Echo host witness fails closed when the native host is unavailable',
  'the CI release gate delegates to the real Echo host witness',
];
export const SHARDS = z.enum(TEST_SHARD_NAMES);
export const SHA = z.string().regex(/^[0-9a-f]{40}$/);
export const DIGEST = z.string().regex(/^[0-9a-f]{64}$/);
const Counter = z.int().nonnegative();
const PositiveId = z.string().regex(/^[1-9][0-9]*$/);
const Outcome = z.enum(['passed', 'failed', 'skipped']);
const Build = z.strictObject({
  commit: SHA, runId: PositiveId.nullable(), attempt: PositiveId.nullable(),
});
const Counts = z.strictObject({
  passed: Counter, failed: Counter, skipped: Counter, cancelled: Counter, todo: Counter,
});
const Witness = z.strictObject({ name: z.enum([NATIVE_WITNESS, ...HOST_TESTS]), outcome: Outcome });

// The replacement and the checkpoint have different package identities.
export const AUTHORED_CORRIDOR = 'authored-replace-range-tick-once';
const Native = z.strictObject({
  corridor: z.literal(AUTHORED_CORRIDOR),
  operation: z.literal('ReplaceRange'),
  replacePackageSha256: DIGEST, replaceCommitId: DIGEST, replaceTipCommitHash: DIGEST,
  replaceStateRoot: DIGEST,
  checkpointOperation: z.literal('declareCheckpoint'),
  packageArtifactHash: DIGEST,
  createReceiptId: DIGEST, replaceReceiptId: DIGEST, checkpointReceiptId: DIGEST,
  createTickDigest: DIGEST, replaceTickDigest: DIGEST, checkpointTickDigest: DIGEST,
  readingId: DIGEST, commitHash: DIGEST,
});

export const Gate = z.strictObject({
  name: z.union([SHARDS, z.literal(NATIVE)]),
  command: z.enum(['npm run release-gate:jedit-echo', ...TEST_SHARD_NAMES.map(shard => 'npm run ci:shard -- ' + shard)]),
  outcome: Outcome,
  counts: Counts,
  witnesses: z.array(Witness),
  native: Native.optional(),
});
export const Observation = z.strictObject({ build: Build, gate: Gate });
export type GateResult = z.infer<typeof Gate>;
export type WitnessOutcome = z.infer<typeof Outcome>;

export function identity(name: string) {
  if (name === NATIVE) return { name, command: 'npm run release-gate:jedit-echo', required: [NATIVE_WITNESS] };
  const shard = SHARDS.parse(name);
  return { name: shard, command: 'npm run ci:shard -- ' + shard, required: shard === TEST_SHARDS.EchoAuthority ? HOST_TESTS : [] };
}

export function buildIdentity() {
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  if (process.env['GITHUB_SHA'] && process.env['GITHUB_SHA'] !== commit) throw Error('checkout does not match workflow commit');
  return Build.parse({
    commit, runId: process.env['GITHUB_RUN_ID'] ?? null, attempt: process.env['GITHUB_RUN_ATTEMPT'] ?? null,
  });
}

export function digest(bytes: string | Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function generatedPackage() {
  const generated = readFileSync('native/jedit-echo-host/src/generated/contract.rs', 'utf8');
  return DIGEST.parse(/pub const GENERATED_RUST_ARTIFACT_HASH: &str =\s*"([0-9a-f]+)";/.exec(generated)?.[1]);
}

export function replacePackageSha256() {
  const lock = JSON.parse(readFileSync('edict/replace-range/rope/edict.build-lock.json', 'utf8'));
  return DIGEST.parse(lock.packageSha256);
}

export function noCounts() {
  return { passed: 0, failed: 0, skipped: 0, cancelled: 0, todo: 0 };
}

export function emptyGate(name: GateResult['name']): GateResult {
  const { command, required } = identity(name);
  return {
    name, command, outcome: 'skipped', counts: noCounts(),
    witnesses: required.map(witness => ({ name: witness, outcome: 'skipped' })),
  };
}

const Tick = z.string().regex(/^[0-9a-f]{64}:[0-9]+:[0-9a-f]{64}$/);
const NativeReport = Native.omit({ createTickDigest: true, replaceTickDigest: true, checkpointTickDigest: true }).extend({
  ok: z.literal(true), createTickId: Tick, replaceTickId: Tick, checkpointTickId: Tick,
}).strip();

export function recordNative(file: string, report: object) {
  const parsed = NativeReport.safeParse(report);
  const gate = emptyGate(NATIVE);
  if (parsed.success && parsed.data.packageArtifactHash === generatedPackage()
    && parsed.data.replacePackageSha256 === replacePackageSha256()
    && parsed.data.replaceCommitId === parsed.data.replaceTipCommitHash
    && parsed.data.commitHash !== parsed.data.replaceCommitId) {
    const { createTickId, replaceTickId, checkpointTickId, ok: _ok, ...opaque } = parsed.data;
    gate.native = {
      ...opaque, createTickDigest: digest(createTickId), replaceTickDigest: digest(replaceTickId),
      checkpointTickDigest: digest(checkpointTickId),
    };
    gate.outcome = 'passed';
  } else {
    gate.outcome = 'failed';
  }
  gate.counts[gate.outcome] = 1;
  gate.witnesses = [{ name: NATIVE_WITNESS, outcome: gate.outcome }];
  writeFileSync(file, JSON.stringify(Observation.parse({ build: buildIdentity(), gate })));
  if (!parsed.success || !gate.native) process.exitCode = 1;
}
