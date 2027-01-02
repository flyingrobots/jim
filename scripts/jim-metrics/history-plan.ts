import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { ceilings } from '../jim-scale-guard/trial.ts';
import { evidenceBytes, guardVersion, measureKey, productMode } from '../jim-scale-guard/manifest.ts';
import { containsPath } from './runtime-seal.ts';
import { EvidenceKind, referenceHost } from './qualification-contract.ts';
import { legacyDigest, legacyText } from './history-proof.ts';
import { requireLedger, walFormat } from './wal-metadata.ts';

export const historyProfile = 'history-legacy';
const path = z.string().min(1).refine(isAbsolute);
const roots = z.array(path).nonempty();
const digest = z.string().regex(/^[a-f0-9]{64}$/u);
const inventory = z.strictObject({ build: roots, data: roots, evidence: roots, logs: roots, backing: roots });
const planSchema = z.strictObject({
  cwd: path, version: z.literal(guardVersion), writableVolume: path, backingImage: path, profile: z.literal(historyProfile),
  terminal: z.literal('pty'), argv: z.array(z.string()).length(3), env: z.strictObject({}), inventory,
  streamBytes: z.number().int().positive().max(ceilings.logs), ceilings: z.custom<typeof ceilings>(v => isDeepStrictEqual(v, ceilings)),
  lease: z.strictObject({ mode: z.literal(productMode), key: z.literal(measureKey), job: z.string().min(1), acquisition: z.string().min(1) }),
});
const schema = z.strictObject({
  plan: planSchema, evidenceDirectory: path, source: path,
  audit: z.strictObject({ cliPath: path, hostPath: path, hostSha256: digest, cliSha256: digest, runtimeDigest: digest, runtimeRoots: roots }),
  manifest: z.strictObject({ kind: z.literal(EvidenceKind.Product),
    reference: z.custom<typeof referenceHost>(v => isDeepStrictEqual(v, referenceHost)), machineId: z.string().min(1).max(256),
    revision: z.string().regex(/^[a-f0-9]{40}$/u), echoPin: z.literal(walFormat.pin), release: digest, frozenNs: z.string().regex(/^\d+$/u),
    cliSha256: digest, hostSha256: digest, runtimeDigest: digest }),
});

function readRegular(file: string, limit: number) {
  requireLedger(isAbsolute(file) && realpathSync(file) === file, 'noncanonical input');
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const initial = fstatSync(fd);
    requireLedger(initial.isFile() && initial.size > 0 && initial.size <= limit, 'input size');
    const data = Buffer.alloc(initial.size + 1);
    requireLedger(readSync(fd, data) === initial.size && fstatSync(fd).ctimeMs === initial.ctimeMs, 'input changed');
    return data.subarray(0, initial.size);
  } finally { closeSync(fd); }
}

export function historyPlan(file: string) {
  const decoded = schema.safeParse(JSON.parse(readRegular(file, evidenceBytes).toString()));
  requireLedger(decoded.success, 'invalid history plan');
  const config = decoded.data;
  const { plan, audit, manifest, source, evidenceDirectory } = config;
  requireLedger(isDeepStrictEqual(plan.argv, [process.execPath, audit.cliPath, source])
    && [source, evidenceDirectory, plan.cwd].every(p => containsPath(plan.writableVolume, p) && realpathSync(p) === p)
    && audit.cliSha256 === manifest.cliSha256 && audit.hostSha256 === manifest.hostSha256
    && audit.runtimeDigest === manifest.runtimeDigest, 'unbound history plan');
  requireLedger(statSync(evidenceDirectory).isDirectory() && readRegular(source, Buffer.byteLength(legacyText)).equals(Buffer.from(legacyText)),
    'incorrect source');
  const realm = legacyDigest(source);
  return { ...config, realm, wal: join(plan.cwd, '.jedit', 'jim', realm) };
}

export type HistoryPlan = ReturnType<typeof historyPlan>;
