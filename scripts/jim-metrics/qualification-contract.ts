import { rssLimit } from './memory.ts';
import type { measureReport } from './report.ts';
import type { PhaseName } from './timing.ts';


const MiB = 1024 ** 2;
const nsPerMs = 1_000_000;
const nsPerSecond = 1_000 * nsPerMs;

export const frozenPolicy = Object.freeze({
  version: 'jim-terminal-qualification/1',
  rssBytes: rssLimit,
  keyP95Ns: 100 * nsPerMs,
  importNs: 120 * nsPerSecond,
  reopenNs: 30 * nsPerSecond,
  controlBytes: 64 * MiB,
  scaleBytes: 1024 * MiB,
  legacyBytes: 2,
  trialCount: 3,
  acceptedHistory: 318,
  tailSamples: 10,
  cadenceKeys: 300,
  cadenceIntervalNs: 100 * nsPerMs,
  cadenceRunNs: 30 * nsPerSecond,
  regressionPercent: 25,
  seed: 951,
});

export const referenceHost = Object.freeze({
  model: 'Apple M5 Pro',
  cpuCores: 18,
  memoryGiB: 64,
  power: 'AC',
  lowPowerMode: false,
  macOS: '27.0.1',
  architecture: 'arm64',
  node: '26.15.1',
  rust: '1.96.0',
  cargoProfile: 'release',
  cargoLocked: true,
  clock: 'process.hrtime.bigint',
  osCache: 'default-unflushed',
});

export const EvidenceKind = Object.freeze({ Product: 'product', Fixture: 'fixture' });
type EvidenceKindName = typeof EvidenceKind[keyof typeof EvidenceKind];
export type PolicyDeclaration = Readonly<Record<keyof typeof frozenPolicy, number | string>>;
export type HostDeclaration = Readonly<Record<keyof typeof referenceHost, number | string | boolean>>;

export interface Manifest {
  kind: EvidenceKindName;
  reference: HostDeclaration;
  machineId: string;
  revision: string;
  echoPin: string;
  cliSha256: string;
  hostSha256: string;
  runtimeDigest: string;
  release: string;
  frozenNs: string;
}

export type TerminalReport = ReturnType<typeof measureReport>;

export interface ProductGuardObservation {
  digest: string;
  phases: readonly PhaseName[];
  elapsedMs: number;
  timedOut: false;
  cliSha256: string;
  hostSha256: string;
  runtimeDigest: string;
}

export interface ProductGuardPort {
  inspect(report: TerminalReport): ProductGuardObservation | null;
}

export interface LaunchAudit {
  kind: EvidenceKindName;
  guardDigest: string;
  echoPin: string;
  release: string;
}
export interface Launch {
  audit: LaunchAudit;
  processId: string;
  machineId: string;
  cliSha256: string;
  hostSha256: string;
  runtimeDigest: string;
  beginNs: string;
  endNs: string;
  report: TerminalReport;
}

export interface CommandProof {
  row: number;
  input: string;
  inputKeys: number;
  inputBytes: number;
  entryFrames: number;
  ticks: number;
  invocations: number;
  invocationBytes: number;
  receipt: string | null;
  obstruction: ObstructionCode | null;
}

export const Obstruction = Object.freeze({
  Overflow: 'cadence-overflow',
  Eof: 'end-of-file',
  Stale: 'stale-basis',
});
type ObstructionCode = typeof Obstruction[keyof typeof Obstruction];

export const VerdictStatus = Object.freeze({
  Qualified: 'qualified',
  FixturePassed: 'fixture-passed',
  LegacyPassed: 'legacy-passed',
  LegacyFixturePassed: 'legacy-fixture-passed',
  Unqualified: 'unqualified',
});

export const Failure = Object.freeze({
  Policy: 'changed-policy',
  Reference: 'reference-mismatch',
  Identity: 'unbound-artifact-or-repeated-process',
  Serial: 'launch-order-or-overlap',
  Guard: 'incomplete-guard',
  Import: 'import-incomplete-or-over-budget',
  Reopen: 'reopen-incomplete-or-over-budget',
  SourceIO: 'source-verification-missing',
  MemoryIncomplete: 'memory-incomplete',
  MemoryUncertain: 'memory-straddles-limit',
  MemoryExceeded: 'memory-limit-exceeded',
  Timing: 'invalid-timing',
  Sample: 'missing-extra-or-unsuccessful-sample',
  Schedule: 'incorrect-command-schedule',
  Proof: 'incomplete-command-proof',
  KeyLatency: 'key-p95-exceeded',
  Trial: 'missing-trial-or-wrong-order',
  Corpus: 'invalid-corpus',
  History: 'truncated-or-rotated-history',
  RecoveryMissing: 'failure-prefix-recovery-missing',
  Recovery: 'failure-prefix-recovery-unqualified',
  Ledger: 'incomplete-history-accounting',
  Cadence: 'incorrect-cadence',
  Negative: 'unexpected-negative-outcome',
});
type FailureCode = typeof Failure[keyof typeof Failure];

export interface Diagnostic { code: FailureCode; path: string }

export class Findings {
  readonly issues: Diagnostic[];
  private readonly path: string;
  constructor(issues: Diagnostic[] = [], path = '') {
    this.issues = issues;
    this.path = path;
  }
  at(segment: string | number) {
    return new Findings(this.issues, this.path ? `${this.path}.${segment}` : String(segment));
  }
  require(condition: boolean, code: FailureCode) {
    if (!condition) this.issues.push({ code, path: this.path });
  }
}

export const hostLabel = referenceHost.model;
export const toolchainLabel = `Node ${referenceHost.node} / Rust ${referenceHost.rust}`;
export const sha256 = (value: string) => /^[\da-f]{64}$/u.test(value);
export const versionPin = (value: string) => /^[\da-f]{40}$/u.test(value);
export const hasText = (value: string) => typeof value === 'string' && value.trim().length > 0;
export const epoch = (value: string) => /^[0-9]+$/u.test(value) ? BigInt(value) : null;
