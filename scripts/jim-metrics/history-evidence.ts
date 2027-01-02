import { createHash } from 'node:crypto';
import { open, realpath } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { freezeMacTrial, guardMacTrial } from '../jim-scale-guard/macos.ts';
import type { FrozenTrial, Plan } from '../jim-scale-guard/macos.ts';
import { Outcome } from '../jim-scale-guard/trial.ts';
import { containsPath } from './runtime-seal.ts';
import { requireLedger } from './wal-metadata.ts';

const maxReceiptBytes = 16 * 1024 * 1024;
const writerPath = fileURLToPath(import.meta.url);
type Binding = FrozenTrial['image'];

export async function freezeBound(plan: Plan, original: Binding) {
  const frozen = await freezeMacTrial(plan);
  requireLedger(frozen.image !== null && (!original || isDeepStrictEqual(original, frozen.image)), 'quota image changed');
  return frozen;
}

export async function retainEvidence(plan: Plan, image: Binding, path: string, value: object) {
  const data = Buffer.from(JSON.stringify(value));
  requireLedger(image !== null && plan.writableVolume !== null && containsPath(plan.writableVolume, path)
    && data.length <= maxReceiptBytes, 'receipt exceeds owned volume or byte bound');
  const digest = createHash('sha256').update(data).digest('hex');
  const frozen = await freezeBound({ ...plan, argv: [process.execPath, writerPath, path, String(data.length), digest],
    terminal: 'pipe', env: {} }, image);
  const receipt = await guardMacTrial(frozen, { onStarted: child => { child.write(data); child.end(); } });
  requireLedger(receipt.outcome === Outcome.Completed && receipt.exit?.quiescent === true && receipt.exit.code === 0, 'guarded evidence write failed');
}

async function writeReceipt() {
  const [path, length, digest] = process.argv.slice(2);
  const expected = Number(length);
  requireLedger(path !== undefined && isAbsolute(path) && await realpath(dirname(path)) === dirname(path)
    && Number.isSafeInteger(expected) && expected > 0 && expected <= maxReceiptBytes, 'invalid receipt arguments');
  const data = Buffer.alloc(expected);
  let offset = 0;
  for await (const part of process.stdin) {
    requireLedger(Buffer.isBuffer(part) && offset + part.length <= expected, 'oversize receipt');
    offset += part.copy(data, offset);
  }
  requireLedger(offset === expected && createHash('sha256').update(data).digest('hex') === digest, 'incomplete receipt');
  const handle = await open(path, 'wx', 0o600);
  try { await handle.writeFile(data); await handle.sync(); } finally { await handle.close(); }
}
if (import.meta.main) await writeReceipt();
