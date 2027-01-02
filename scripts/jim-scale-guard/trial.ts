/** Byte reservations include the largest burst possible before a monitor can run. */
const MiB = 1024 ** 2;
const GiB = 1024 ** 3;
export const ceilings = Object.freeze({
  build: 20 * GiB, data: 4 * GiB, logs: 128 * MiB, free: 50 * GiB,
  durationMs: 30 * 60_000, freshnessMs: 5_000,
});
export const GuardReason = Object.freeze({ Cancelled: 'cancelled' });
export const Outcome = Object.freeze({ Denied: 'denied', Completed: 'completed', Stopped: 'stopped' });
export interface Usage {
  measuredMs: number;
  build: number;
  data: number;
  logs: number;
  free: number;
  pendingData: number;
  pendingLogs: number;
  pendingBacking: number;
  backing: { path: string; bytes: number }[];
  quotaFree: number | null;
  pressure: boolean;
}
export interface GroupExit { code: number | null; signal: string | null; quiescent: boolean }
export interface Group {
  exited(): boolean;
  fault(): boolean;
  settle(stop: boolean): Promise<GroupExit>;
}
export interface GuardPorts {
  now(): number;
  wait(): Promise<void>;
  enforce(): Promise<void>;
  admitted(): Promise<boolean>;
  measure(): Promise<Usage>;
  onUsage?(usage: Usage): void;
  launch(): Promise<Group>;
}
export interface Receipt {
  timedOut?: boolean;
  outcome: string;
  reason: string;
  initial: Usage | null;
  final: Usage | null;
  exit: GroupExit | null;
  elapsedMs: number;
}
export function refusal(reason: string): Receipt {
  return { outcome: Outcome.Denied, reason: reason.slice(0, 1024), initial: null, final: null, exit: null, elapsedMs: 0 };
}
function usageWithinBudget(u: Usage, now: number): boolean {
  return usageWithinLimits(u) && Number.isFinite(u.measuredMs) && u.measuredMs >= 0 && u.measuredMs <= now
    && now - u.measuredMs <= ceilings.freshnessMs;
}

export function usageWithinLimits(u: Usage): boolean {
  const bytes = [u.build, u.data, u.logs, u.free, u.pendingData, u.pendingLogs, u.pendingBacking];
  if (!Array.isArray(u.backing) || !u.backing.length || !u.backing.every(b =>
    typeof b.path === 'string' && b.path.length > 0 && Number.isSafeInteger(b.bytes) && b.bytes >= u.free)) return false;
  if (u.quotaFree !== null && (!Number.isSafeInteger(u.quotaFree) || u.quotaFree < 0)) return false;
  return u.pressure === false && bytes.every(n => Number.isSafeInteger(n) && n >= 0)
    && u.logs <= u.data && u.pendingLogs <= u.pendingData
    && u.build <= ceilings.build && u.data <= ceilings.data - u.pendingData
    && u.logs <= ceilings.logs - u.pendingLogs && u.pendingBacking >= u.pendingData
    && u.free - u.pendingBacking >= ceilings.free;
}
class Stop extends Error {}
async function observe(ports: GuardPorts, receipt: Receipt, signal: AbortSignal, start: number) {
  const sample = await ports.measure();
  if (!receipt.initial) receipt.initial = sample;
  ports.onUsage?.(structuredClone(sample));
  if (!await ports.admitted()) throw new Stop('exclusive custody unavailable');
  const now = ports.now();
  if (!usageWithinBudget(sample, now)) throw new Stop('incomplete, stale or insufficient capacity');
  if (signal.aborted) throw new Stop(GuardReason.Cancelled);
  if (!Number.isFinite(now) || now < start || now - start >= ceilings.durationMs) throw new Stop('deadline');
}
export async function runGuardedTrial(ports: GuardPorts, signal: AbortSignal): Promise<Receipt> {
  const start = ports.now();
  const receipt = refusal('monitor failed');
  let group: Group | undefined;
  let normal = false;
  try {
    await ports.enforce();
    await observe(ports, receipt, signal, start);
    group = await ports.launch();
    while (!group.exited()) {
      if (group.fault()) throw new Stop('stream or observer failed');
      await ports.wait();
      await observe(ports, receipt, signal, start);
    }
    if (group.fault()) throw new Stop('stream or observer failed');
    normal = true;
    receipt.reason = 'child exited';
  } catch (error) {
    if (error instanceof Error) receipt.reason = error.message || 'monitor failed';
  }
  if (group) {
    receipt.outcome = Outcome.Stopped;
    try {
      receipt.exit = await group.settle(!normal);
      receipt.final = await ports.measure();
      ports.onUsage?.(structuredClone(receipt.final));
      const custody = normal ? await ports.admitted() : false;
      const now = ports.now();
      if (!receipt.exit.quiescent) receipt.reason = 'group still active';
      else if (!usageWithinBudget(receipt.final, now)) receipt.reason = 'final usage invalid';
      else if (normal && signal.aborted) receipt.reason = GuardReason.Cancelled;
      else if (normal && receipt.exit.code !== 0) receipt.reason = 'child or stream failed';
      else if (normal && !custody) receipt.reason = 'exclusive custody unavailable';
      else if (normal && (!Number.isFinite(now) || now < start || now - start >= ceilings.durationMs)) receipt.reason = 'deadline';
      else if (normal) receipt.outcome = Outcome.Completed;
    } catch (error) {
      receipt.reason = error instanceof Error ? error.message || 'final accounting failed' : 'final accounting failed';
    }
  }
  receipt.reason = receipt.reason.slice(0, 1024);
  receipt.elapsedMs = ports.now() - start;
  return receipt;
}
