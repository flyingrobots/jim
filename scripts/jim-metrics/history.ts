import { EvidenceKind, VerdictStatus } from './qualification-contract.ts';
import { runHistory } from './history-control.ts';
import { historyPlan, historyProfile } from './history-plan.ts';
import { ProductHistory } from './history-product.ts';
import { productGuard } from './run.ts';
import { legacyDigest } from './history-proof.ts';
import { completedNs } from './qualification-launch.ts';
import { Phase, Status } from './timing.ts';
import { LedgerError, requireLedger } from './wal-metadata.ts';

const publicGuardReasons = new Set([
  'cancelled', 'deadline', 'exclusive custody unavailable', 'incomplete, stale or insufficient capacity',
  'child or stream failed', 'child exited', 'group still active', 'stream or observer failed', 'final usage invalid',
]);
type Result = Awaited<ReturnType<typeof runHistory>>;
type Attempt = ProductHistory['attempts'][number];
function launchSummary(attempt: Attempt) {
  const { launch, segment, sourceVerification, failure, stored } = attempt;
  const { report } = launch;
  const { memory, guard } = report;
  const first = report.rows[0];
  return { segment, failure, stored, extension: attempt.extension, digest: report.digest, elapsedMs: guard.elapsedMs, outcome: guard.outcome,
    reason: publicGuardReasons.has(guard.reason) ? guard.reason : 'other-guard-diagnostic',
    quiescent: guard.exit?.quiescent ?? null, code: guard.exit?.code ?? null, timedOut: guard.timedOut ?? null,
    openNs: completedNs(first), sourceVerification, lowerRssBytes: memory.lowerBytes, upperRssBytes: memory.upperBytes,
    rssCoverage: memory.coverage, rssIntervalNs: memory.intervalNs, rssSamples: memory.series.length,
    processCount: memory.lifetimes.pids.length, observedScratchPeakBytes: report.observedScratchPeakBytes,
    observedLogPeakBytes: report.observedLogPeakBytes, backpressureRows: report.backpressure,
    events: report.rows.map(row => [row.ordinal, row.phase, row.status, row.intendedNs, row.dispatchNs, row.frameNs, row.decidedNs]) };
}
function summary(result: Result, product: ProductHistory) {
  const { verdict, failure, recoveryFailure } = result;
  const { manifest } = verdict;
  const firstFailedAttempt = product.attempts.find(attempt => attempt.failure);
  const failedRow = firstFailedAttempt?.launch.report.rows.find(row => row.status !== Status.Complete);
  const failedSegment = firstFailedAttempt?.segment;
  const firstUnverified = firstFailedAttempt?.launch.report.rows[(firstFailedAttempt?.verifiedEntries ?? 0) + 1];
  const failureEvent = firstUnverified?.phase === Phase.Toggle ? firstUnverified : failedRow;
  const failedKey = failedSegment && failureEvent?.phase === Phase.Toggle ? failedSegment.start + failureEvent.ordinal - 1 : null;
  return { profile: historyProfile, status: failure || recoveryFailure ? VerdictStatus.Unqualified : verdict.status, frozenVerdict: verdict.status,
    policy: verdict.policy, declaration: { ...manifest, machineId: legacyDigest(manifest.machineId) },
    failure, recoveryFailure, failedSegment: result.failedSegment, failedKey, accepted: verdict.accepted,
    issues: verdict.issues, failureRecovery: verdict.failureRecovery, durableExtension: result.durableExtension,
    checkpoints: verdict.checkpoints, selectedLatenciesNs: verdict.selectedLatenciesNs,
    launches: product.attempts.map(launchSummary), eventColumns: ['row', 'phase', 'status', 'intendedNs', 'dispatchNs', 'frameNs', 'decidedNs'],
    commandCosts: product.proof.costs };
}

async function main() {
  const [flag, profile, path, ...extra] = process.argv.slice(2);
  requireLedger(flag === '--profile' && profile === historyProfile && !!path && extra.length === 0, 'expected --profile history-legacy ABSOLUTE-PLAN');
  const config = historyPlan(path);
  const cancel = new AbortController();
  const abort = () => cancel.abort();
  process.once('SIGINT', abort);
  process.once('SIGTERM', abort);
  try {
    const adapter = new ProductHistory(config, cancel.signal);
    const result = await runHistory(config.manifest, config.realm, segment => adapter.run(segment), productGuard);
    const publicResult = summary(result, adapter);
    console.log(JSON.stringify(publicResult));
    if (config.manifest.kind !== EvidenceKind.Product || publicResult.status !== VerdictStatus.LegacyPassed) process.exitCode = 1;
  } finally {
    process.off('SIGINT', abort);
    process.off('SIGTERM', abort);
  }
}

if (import.meta.main) main().catch((error: Error) => {
  console.log(JSON.stringify({ profile: historyProfile, status: VerdictStatus.Unqualified,
    failure: error instanceof LedgerError ? error.message : 'invalid-or-unavailable-plan' }));
  process.exitCode = 1;
});
