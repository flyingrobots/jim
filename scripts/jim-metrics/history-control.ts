import { judgeLegacyHistory } from './qualification-history.ts';
import { frozenPolicy } from './qualification-contract.ts';
import type { Manifest, ProductGuardPort } from './qualification-contract.ts';
import { historyCheckpoints } from './qualification-history-types.ts';
import type { HistoryLaunch, LegacyHistoryEvidence } from './qualification-history-types.ts';
import type { HistoryDriver } from './history-driver.ts';

export interface Segment { index: number; start: number; end: number; recovery: boolean }
export interface SegmentOutcome {
  item: HistoryLaunch | null;
  safe: boolean;
  failure: string | null;
  retainedGenesis?: boolean;
  extension?: HistoryDriver['extension'];
}
export type RunSegment = (segment: Segment) => Promise<SegmentOutcome>;

// Every segment includes its opening, even the final no-command verification.
export async function runHistory(manifest: Manifest, realm: string, run: RunSegment, guard?: ProductGuardPort) {
  const launches: HistoryLaunch[] = [];
  const evidence: LegacyHistoryEvidence = { manifest, realm, policy: frozenPolicy, launches };
  let failedSegment: Segment | null = null;
  let durableExtension: HistoryDriver['extension'] = null;
  let start = 0, failure: string | null = null, recoveryFailure: string | null = null;
  for (const [index, end] of [...historyCheckpoints, frozenPolicy.acceptedHistory].entries()) {
    const segment = { index, start, end, recovery: false };
    const result = await run(segment);
    if (result.item) launches.push(result.item);
    const accepted = start + (result.item?.entries.filter(entry => entry.state !== null).length ?? 0);
    failure = result.failure ?? (accepted === end && result.item ? null : 'incomplete-segment');
    if (failure) {
      failedSegment = segment;
      evidence.stopped = true;
      if (result.safe && (launches.length || result.retainedGenesis)) {
        const cold = await run({ index: index + 1, start: accepted, end: accepted, recovery: true });
        recoveryFailure = cold.failure;
        durableExtension = cold.extension ?? null;
        if (cold.item) evidence.failureRecovery = cold.item;
      }
      break;
    }
    start = end;
  }
  return { failure, recoveryFailure, failedSegment, durableExtension, verdict: judgeLegacyHistory(evidence, guard) };
}
