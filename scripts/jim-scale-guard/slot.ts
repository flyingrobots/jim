import { lstat, mkdir, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { privateMode } from './manifest.ts';
import type { Plan } from './manifest.ts';
import { Unavailable } from './system.ts';
import { Outcome } from './trial.ts';

// One literal path for all product plans. /private/tmp is root-owned and sticky on Darwin.
export const productSlot = '/private/tmp/flyingrobots-jim-scale-active-trial';
interface CustodyResult { outcome: string; exit: { quiescent: boolean } | null }
export async function withTrialSlot<T extends CustodyResult>(
  plan: Plan, hostSlot: string, lease: () => Promise<boolean>, work: (owned: () => Promise<boolean>) => Promise<T>,
) {
  const evidence = plan.inventory.evidence[0];
  if (!evidence || !await lease()) throw new Unavailable('exclusive custody unavailable');
  const path = plan.lease.mode === privateMode ? join(evidence, '.jim-scale-control-lease') : hostSlot;
  await mkdir(path, { mode: 0o700 });
  const original = await lstat(path);
  async function owned() {
    try {
      const current = await lstat(path);
      return current.isDirectory() && current.ino === original.ino && current.dev === original.dev;
    } catch { return false; }
  }
  // An exception or missing post-launch exit leaves the claim in place for recovery.
  const result = await work(owned);
  if ((result.exit?.quiescent || result.outcome === Outcome.Denied) && await owned()) await rmdir(path);
  return result;
}
