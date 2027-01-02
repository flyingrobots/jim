import { Acquisition, Memory } from '../../scripts/jim-metrics/memory.ts';
import { measureReport } from '../../scripts/jim-metrics/report.ts';
import { Phase, Status } from '../../scripts/jim-metrics/timing.ts';
import type { PhaseName, TimedEvent } from '../../scripts/jim-metrics/timing.ts';
import { EvidenceKind, frozenPolicy, hostLabel, referenceHost, toolchainLabel } from '../../scripts/jim-metrics/qualification-contract.ts';
import type { CommandProof, Launch, Manifest } from '../../scripts/jim-metrics/qualification-contract.ts';
import type { HistoryEntry, HistoryLaunch, HistoryState, LegacyHistoryEvidence } from '../../scripts/jim-metrics/qualification-history-types.ts';
import { Outcome } from '../../scripts/jim-scale-guard/trial.ts';
import type { Usage } from '../../scripts/jim-scale-guard/trial.ts';

export const ms = 1_000_000;
export const legacySource = 'af1c08098cf119bb4981729721714a4b9948dbcb6b5fff21cb0f45f06ad1f7ea';
const legacyToggled = '58bb119c35513a451d24dc20ef0e9031ec85b35bfc919d263e7e5d9868909cb5';

export const manifest: Manifest = {
  kind: EvidenceKind.Fixture, reference: referenceHost, machineId: 'fixture-machine', revision: 'a'.repeat(40),
  echoPin: 'b'.repeat(40), cliSha256: 'c'.repeat(64), hostSha256: 'd'.repeat(64), release: 'fixture-release', frozenNs: '1', runtimeDigest: 'e'.repeat(64),
};

export function proof(row: number, input: string): CommandProof {
  return {
    row, input, inputKeys: input.length, inputBytes: input.length, entryFrames: input.length === 1 ? 0 : input.length - 1,
    ticks: 1, invocations: 1, invocationBytes: 500, receipt: `receipt-${row}`, obstruction: null,
  };
}

const usage: Usage = {
  measuredMs: 0, build: 0, data: 0, logs: 0, free: 55 * 1024 ** 3, pendingData: 0, pendingLogs: 0,
  pendingBacking: 0, backing: [{ path: 'fake-volume', bytes: 55 * 1024 ** 3 }], quotaFree: 0, pressure: false,
};

interface LaunchOptions {
  index: number;
  phases: readonly PhaseName[];
  runOrder?: number;
  bytes?: number;
}

export function launchFixture(options: LaunchOptions): Launch {
  const { index, phases, runOrder = 1, bytes = 2 } = options;
  const begin = BigInt(index + 1) * 600_000_000_000n;
  const end = begin + 480_000_000_000n;
  const rows: TimedEvent[] = phases.map((phase, i) => ({
    ordinal: i + 1, phase, intendedNs: i * ms, dispatchNs: i * ms,
    frameNs: (i + 1) * ms, decidedNs: (i + 1) * ms, status: Status.Complete,
  }));
  const rss = new Memory(ms);
  const processes = [{ pid: 3, bytes: 128 * 1024 ** 2 }, { pid: 4, bytes: 128 * 1024 ** 2 }];
  rss.sample({ beginNs: 0, endNs: 0, acquisition: Acquisition.Simultaneous, processes });
  const memory = rss.result({ complete: true, pids: [3, 4], highWater: processes });
  const verification = phases[0] === Phase.Reopen ? { beginNs: 0, endNs: ms, readBytes: bytes } : null;
  const initial = structuredClone(usage), final = structuredClone(usage);
  const guard = { timedOut: false, outcome: Outcome.Completed, reason: 'completed', elapsedMs: Number(end - begin) / ms,
    initial, final, exit: { code: 0, signal: null, quiescent: true } };
  const info = { revision: manifest.revision, hostClass: hostLabel, toolchain: toolchainLabel, runOrder,
    seed: frozenPolicy.seed, workloadBytes: bytes, freshProcess: true, emptyJimCache: phases[0] === Phase.ColdImport,
    osCache: referenceHost.osCache };
  const digest = String(index).padStart(64, '0');
  const report = measureReport(info, {
    digest, expectedPhases: phases, guard, rows, memory, usage: [initial, final], backpressure: [],
    verification, errors: [], epochNs: String(begin),
  });
  return { audit: { kind: manifest.kind, guardDigest: digest, echoPin: manifest.echoPin, release: manifest.release },
    machineId: manifest.machineId, cliSha256: manifest.cliSha256, hostSha256: manifest.hostSha256, runtimeDigest: manifest.runtimeDigest,
    processId: `process-${index}`, beginNs: String(begin), endNs: String(end),
    report: { ...report, expectedPhases: phases } };
}

function recordId(ordinal: number) { return String(ordinal).padStart(64, '0'); }
function recordIds(retained: number) { return Array.from({ length: retained }, (_, index) => recordId(index + 1)); }

function state(retained: number): HistoryState {
  return {
    retained, head: `head-${retained}`, bytes: 2, cursor: 0, sourceDigest: legacySource,
    editedDigest: retained % 2 ? legacyToggled : legacySource, registerDigest: 'e'.repeat(64),
  };
}

function accounting(retained: number) {
  const walBytes = 1024 + 500 * retained;
  const cumulativeLogicalWrites = Array.from({ length: retained }, (_, i) => 1024 + 500 * (i + 1))
    .reduce((sum, value) => sum + value, 0);
  return { walBytes, cumulativeLogicalWrites };
}

export function legacyHistory(): LegacyHistoryEvidence {
  const realm = 'legacy-realm';
  const launches: HistoryLaunch[] = [0, 10, 100, 300, 318].map((retained, index, checkpoints) => {
    const length = (checkpoints[index + 1] ?? retained) - retained;
    const entries: HistoryEntry[] = Array.from({ length }, (_, step) => ({
      command: { ...proof(step + 2, '~'), receipt: `legacy-receipt-${retained + step + 1}` },
      predecessor: state(retained + step).head, recordId: recordId(retained + step + 1), state: state(retained + step + 1), accounting: accounting(retained + step + 1),
    }));
    const opening = index === 0 ? Phase.ColdImport : Phase.Reopen;
    return { realm, entries, launch: launchFixture({
      index, phases: [opening, ...Array.from({ length }, () => Phase.Toggle), Phase.Shutdown],
    }), recovered: { state: state(retained), accounting: accounting(retained), replayedRecords: retained, recordIds: recordIds(retained),
      derivedGenesisExecutions: retained * (retained + 1) / 2 } };
  });
  return { policy: frozenPolicy, manifest, realm, launches };
}

export const productSource = 'f'.repeat(64);
export const productToggled = '0'.repeat(64);

interface HistoryFixture {
  firstIndex: number;
  runOrder: number;
  bytes: number;
  motion: boolean;
}

export function historyFixture(options: HistoryFixture) {
  const { firstIndex, runOrder, bytes, motion } = options;
  const realm = `history-${firstIndex}`;
  const historyState = (retained: number) => ({
    ...state(retained), bytes, head: motion ? 'motion-head' : `head-${retained}`, cursor: motion ? retained % 2 : 0,
    sourceDigest: productSource, editedDigest: !motion && retained % 2 ? productToggled : productSource,
  });
  const launches: HistoryLaunch[] = [0, 10, 100, 300, 318].map((retained, index, checkpoints) => {
    const length = (checkpoints[index + 1] ?? retained) - retained;
    const entries = Array.from({ length }, (_, step) => {
      const n = retained + step + 1;
      const input = motion ? (n % 2 ? 'l' : 'h') : '~';
      return { command: { ...proof(step + 2, input), receipt: `history-${firstIndex}-${n}` },
        predecessor: historyState(n - 1).head, recordId: recordId(n), state: historyState(n), accounting: accounting(n) };
    });
    const opening = index === 0 ? Phase.ColdImport : Phase.Reopen;
    return { realm, entries, launch: launchFixture({ runOrder, bytes, index: firstIndex + index,
      phases: [opening, ...entries.map(() => motion ? Phase.Navigation : Phase.Toggle), Phase.Shutdown],
    }), recovered: { state: historyState(retained), accounting: accounting(retained), replayedRecords: retained, recordIds: recordIds(retained),
      derivedGenesisExecutions: retained * (retained + 1) / 2 } };
  });
  return { realm, launches };
}
