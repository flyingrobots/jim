import { isDeepStrictEqual } from 'node:util';
import { sandboxArgs } from './confinement.ts';
import { withTrialSlot, productSlot } from './slot.ts';
import { openVolume } from './volume.ts';
import { sealManifest, sampleMs, privateMode, validPlan, validManifest, teardownMs } from './manifest.ts';
import type { Receipt } from './trial.ts';
import type { FrozenTrial, Plan } from './manifest.ts';
import { ceilings, refusal, runGuardedTrial } from './trial.ts';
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
export function guardedObserver(observer: Observer, signal: AbortSignal, expired: () => boolean): Observer {
  function checkInput() {
    if (expired()) throw new Unavailable('deadline');
    if (signal.aborted) throw new Unavailable('cancelled');
  }
  return {
    ...observer, signal,
    onRelease() {
      checkInput();
      observer.onRelease?.();
      checkInput();
    },
    onStarted: session => observer.onStarted?.({
      pid: session.pid, end: () => session.end(),
      write(bytes) {
        checkInput();
        return session.write(bytes);
      },
    }),
    onBytes: bytes => {
      if (expired()) observer.onTimeout?.();
      else if (!signal.aborted) observer.onBytes?.(bytes);
    },
  };
}
async function guarded(frozen: FrozenTrial, observer: Observer, owned: () => Promise<boolean>) {
  const plan = frozen.plan;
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
  const expired = () => deadline.aborted || performance.now() - start >= ceilings.durationMs;
  const receipt = await runGuardedTrial({
    now: () => performance.now(), wait: () => wait(),
    enforce: async () => {
      await store.prepare(frozen.image);
      await observer.beforeLaunch?.(structuredClone(frozen));
      await output(sandbox, [...args, '/usr/bin/true']);
    },
    admitted: async () => await owned() && await custody(plan, start),
    measure: () => store.measure(readStreamed()),
    onUsage: usage => observer.onUsage?.(usage),
    launch: async () => {
      observer.onLaunching?.();
      const result = await launchGroup({
        argv: command, cwd: plan.cwd, env, pty: plan.terminal === 'pty', streamBytes: plan.streamBytes,
      }, guardedObserver(observer, signal, expired));
      wait = () => result.wait(sampleMs);
      readStreamed = result.streamed;
      return result.group;
    },
  }, signal);
  receipt.timedOut = expired();
  if (receipt.timedOut && receipt.reason === 'cancelled') receipt.reason = 'deadline';
  return receipt;
}
export async function freezeMacTrial(input: Plan): Promise<FrozenTrial> {
  const plan = structuredClone(input);
  const draft = sealManifest(plan, null);
  if (!validPlan(draft)) throw new Unavailable('incomplete manifest');
  const i = plan.inventory;
  const volume = await openVolume(plan, [...i.build, ...i.data, ...i.logs, ...i.evidence]);
  await volume?.read();
  return sealManifest(plan, volume?.imageIdentity ?? null);
}
interface ObservedTrial { receipt: Receipt; frozen: FrozenTrial }
const observedTrials = new WeakMap<Receipt, ObservedTrial>();
export function observedMacTrial(receipt: Receipt) {
  const captured = observedTrials.get(receipt);
  return captured && isDeepStrictEqual(captured.receipt, receipt) ? structuredClone(captured.frozen) : null;
}

export async function guardMacTrial(frozen: FrozenTrial, observer: Observer = {}) {
  const id = frozen.digest;
  try {
    const captured = structuredClone(frozen);
    if (!validManifest(captured)) throw new Unavailable('changed or incomplete manifest');
    if (process.platform !== 'darwin') throw new Unavailable('macOS storage and confinement unavailable');
    const { plan } = captured;
    const receipt = await withTrialSlot(plan, productSlot, () => custody(plan, performance.now()), owned => guarded(captured, observer, owned));
    const result = { ...receipt, digest: id, image: captured.image, enforcement: captured.enforcement, manifest: plan };
    observedTrials.set(result, { receipt: structuredClone(result), frozen: structuredClone(captured) });
    return result;
  } catch (error) {
    return { ...refusal(error instanceof Error ? error.message : 'admission failed'), digest: id, manifest: null };
  }
}
