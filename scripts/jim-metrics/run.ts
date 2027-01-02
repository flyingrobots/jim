import { metricSchedule } from './schedule.ts';
import { createHash } from 'node:crypto';
import { waitedRuntime } from './wait-files.ts';
import { guardMacTrial, observedMacTrial } from '../jim-scale-guard/macos.ts';
import type { FrozenTrial, Observer } from '../jim-scale-guard/macos.ts';
import type { Usage } from '../jim-scale-guard/trial.ts';
import type { Memory } from './memory.ts';
import { TerminalSession } from './session.ts';
import type { Driver } from './session.ts';
import { productMode } from '../jim-scale-guard/manifest.ts';
import type { ProductGuardObservation, ProductGuardPort, TerminalReport } from './qualification-contract.ts';
import { Status, type Clock } from './timing.ts';
import { measureReport } from './report.ts';
import type { RunInfo, Verification } from './report.ts';

export function monotonic() {
  const origin = process.hrtime.bigint();
  return { epochNs: String(origin), now: () => Number(process.hrtime.bigint() - origin) };
}
export interface Sampler {
  beforeLaunch?(frozen: FrozenTrial): Promise<void>;
  start(pid: number): void;
  finish(): Promise<ReturnType<Memory['result']>>;
}
export interface MeasurementPorts {
  time: { epochNs: string; now: Clock };
  guard: typeof guardMacTrial;
  sampler: Sampler;
  verification(): Verification | null;
  sink(result: ReturnType<typeof measureReport>): void;
}
export interface Trial {
  frozen: FrozenTrial; info: RunInfo; driver: Driver; signal: AbortSignal;
}
interface CapturedProductReport { payloadDigest: string; observation: ProductGuardObservation }
const reportDigest = (report: TerminalReport) => createHash('sha256').update(JSON.stringify(report)).digest('hex');
const observedReports = new WeakMap<TerminalReport, CapturedProductReport>();

export const productGuard: ProductGuardPort = {
  inspect(report) {
    const captured = observedReports.get(report);
    return captured && captured.payloadDigest === reportDigest(report) ? structuredClone(captured.observation) : null;
  },
};

function captureProductReport(report: TerminalReport, digest: string) {
  const frozen = observedMacTrial(report.guard);
  if (!frozen || frozen.digest !== digest || frozen.digest !== report.digest || frozen.plan.lease.mode !== productMode
    || frozen.plan.terminal !== 'pty' || !frozen.image || report.guard.timedOut !== false) return;
  const { env } = frozen.plan;
  const cliSha256 = env['JIM_METRICS_CLI_SHA256'];
  const hostSha256 = env['JIM_METRICS_HOST_SHA256'];
  const runtimeDigest = env['JIM_METRICS_RUNTIME_DIGEST'];
  const runtime = waitedRuntime(report.memory.lifetimes);
  if (!runtime || runtime.guardDigest !== frozen.digest || runtime.cliSha256 !== cliSha256 || runtime.hostSha256 !== hostSha256
    || runtime.runtimeDigest !== runtimeDigest || !env['JIM_METRICS_RUNTIME_IDENTITY']) return;
  observedReports.set(report, { payloadDigest: reportDigest(report), observation: {
    digest, phases: metricSchedule(frozen.plan), elapsedMs: report.guard.elapsedMs, timedOut: false,
    ...runtime,
  } });
}

export async function measureTerminal(trial: Trial, ports: MeasurementPorts) {
  if (trial.frozen.plan.terminal !== 'pty') throw new RangeError('measurement requires a guarded PTY');
  const expectedPhases = metricSchedule(trial.frozen.plan);
  const cancel = new AbortController();
  const session = new TerminalSession(ports.time.now, trial.driver, () => cancel.abort());
  const usage: Usage[] = [];
  const observer: Observer = {
    signal: AbortSignal.any([trial.signal, cancel.signal]),
    beforeLaunch: frozen => ports.sampler.beforeLaunch?.(frozen),
    onTimeout: () => session.timeout(),
    onRelease: () => session.release(),
    onStarted: transport => { session.attach(transport); ports.sampler.start(transport.pid); },
    onBytes: bytes => { if (trial.signal.aborted) session.timeout(); else session.bytes(bytes); },
    onUsage: sample => usage.push(sample),
  };
  const receipt = await ports.guard(trial.frozen, observer);
  session.finish(trial.signal.aborted || receipt.timedOut || receipt.reason === 'deadline' ? Status.Timeout : Status.Missing);
  const memory = await ports.sampler.finish();
  const report = measureReport(trial.info, {
    expectedPhases, digest: receipt.digest, guard: receipt, rows: session.timing.rows, usage, memory, epochNs: ports.time.epochNs,
    errors: session.faults, verification: ports.verification(), backpressure: session.backpressure,
  });
  captureProductReport(report, trial.frozen.digest);
  ports.sink(report);
  return report;
}
