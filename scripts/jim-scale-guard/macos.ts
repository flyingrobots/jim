import { mkdir, rmdir, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { sampleMs, privateMode, validManifest, teardownMs } from './manifest.ts';
import type { FrozenTrial, Plan } from './manifest.ts';
import { ceilings, refusal, runGuardedTrial, Outcome } from './trial.ts';
import { Storage } from './storage.ts';
import { output, Unavailable, record, decodedJson } from './system.ts';
import { launchGroup } from './group.ts';
import type { Observer } from './group.ts';
export { freezeTrial, privateControl } from './manifest.ts';
export type { Plan, FrozenTrial, Grant, Inventory } from './manifest.ts';
export type { Session, Observer } from './group.ts';
const sandbox = '/usr/bin/sandbox-exec';
const lockStore = '/Users/Shared/git-locks/workstation.git';
const executablePath = '/usr/bin:/bin:/usr/sbin:/sbin:/opt/homebrew/bin';
function sandboxArgs(plan: Plan) {
  const policy = [
    '(version 1)(allow default)',
    '(deny file-write* network* mach-lookup mach-register file-mount file-unmount (with no-report))',
    '(deny signal (with no-report))(allow signal (target same-sandbox))',
    '(deny syscall-unix (syscall-number SYS_setpgid) (syscall-number SYS_setsid))',
    '(deny syscall-unix (with errno ENOSYS) (syscall-number SYS_posix_spawn))',
    '(allow file-write-data (literal "/dev/null"))',
  ];
  const args: string[] = [];
  if (plan.writableVolume) {
    args.push('-D', 'WRITABLE=' + plan.writableVolume);
    policy.push('(allow file-write* (subpath (param "WRITABLE")))');
  }
  return [...args, '-p', policy.join('\n')];
}
async function custody(plan: Plan, start: number) {
  if (plan.lease.mode === privateMode) return true;
  const lease = plan.lease;
  const env = { PATH: executablePath, HOME: process.env['HOME'], GIT_LOCKS_STORE: lockStore };
  const entry = decodedJson(await output('/opt/homebrew/bin/git-locks', ['show', '--job', lease.job], env));
  const needed = ceilings.durationMs - (performance.now() - start) + teardownMs;
  return record(entry) && entry['state'] === 'live' && entry['acquisition'] === lease.acquisition && entry['job'] === lease.job
    && Array.isArray(entry['paths']) && entry['paths'].includes(lease.key) && typeof entry['remaining'] === 'number'
    && entry['remaining'] * 1000 > needed;
}
async function guarded(plan: Plan, observer: Observer, privateLease: () => Promise<boolean>) {
  const store = new Storage(plan);
  const args = sandboxArgs(plan);
  const env = { PATH: executablePath, HOME: plan.cwd, TMPDIR: plan.cwd };
  const environment = Object.entries(plan.env).map(([k, v]) => k + '=' + v);
  const command = [sandbox, ...args, '/usr/bin/env', ...environment, ...plan.argv];
  const start = performance.now();
  let readStreamed = () => 0;
  let wait = async () => {};
  const deadline = AbortSignal.timeout(ceilings.durationMs);
  const signal = observer.signal ? AbortSignal.any([deadline, observer.signal]) : deadline;
  return runGuardedTrial({
    now: () => performance.now(), wait: () => wait(),
    enforce: async () => { await store.prepare(); await output(sandbox, [...args, '/usr/bin/true']); },
    admitted: () => plan.lease.mode === privateMode ? privateLease() : custody(plan, start),
    measure: () => store.measure(readStreamed()),
    onUsage: observer.onUsage,
    launch: async () => {
      const result = await launchGroup({
        argv: command, cwd: plan.cwd, env, pty: plan.terminal === 'pty', streamBytes: plan.streamBytes,
      }, { ...observer, signal });
      wait = () => result.wait(sampleMs);
      readStreamed = result.streamed;
      return result.group;
    },
  }, signal);
}
export async function guardMacTrial(frozen: FrozenTrial, observer: Observer = {}) {
  const id = frozen.digest;
  let privateLease = async () => false;
  let held: string | null = null;
  let release = true;
  try {
    const captured = structuredClone(frozen);
    if (!validManifest(captured)) throw new Unavailable('changed or incomplete manifest');
    if (process.platform !== 'darwin') throw new Unavailable('macOS storage and confinement unavailable');
    const { plan } = captured;
    if (plan.lease.mode === privateMode) {
      const evidence = plan.inventory.evidence[0];
      if (!evidence) throw new Unavailable('missing control evidence root');
      const lock = join(evidence, '.jim-scale-control-lease');
      await mkdir(lock, { mode: 0o700 });
      held = lock;
      const original = await lstat(lock);
      privateLease = async () => {
        try {
          const current = await lstat(lock);
          return current.ino === original.ino && current.dev === original.dev;
        } catch { return false; }
      };
    }
    const receipt = await guarded(plan, observer, privateLease);
    release = !receipt.exit ? receipt.outcome === Outcome.Denied : receipt.exit.quiescent;
    return { ...receipt, digest: id, manifest: plan };
  } catch (error) {
    return { ...refusal(error instanceof Error ? error.message : 'admission failed'), digest: id, manifest: null };
  } finally {
    if (held && release && await privateLease()) await rmdir(held);
  }
}
