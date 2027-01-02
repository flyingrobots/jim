import { type CadenceEvidence } from '../../scripts/jim-metrics/qualification-cadence.ts';
import type { Launch } from '../../scripts/jim-metrics/qualification-contract.ts';
import type { MixedCommand, PositionProof, RecoveryFrame } from '../../scripts/jim-metrics/qualification-mixed.ts';
import type { QualificationEvidence, SizeRun } from '../../scripts/jim-metrics/qualification.ts';
import { frozenPolicy, Obstruction, referenceHost } from '../../scripts/jim-metrics/qualification-contract.ts';
import { Phase } from '../../scripts/jim-metrics/timing.ts';
import type { PhaseName } from '../../scripts/jim-metrics/timing.ts';
import { historyFixture, launchFixture, manifest, ms, productSource, productToggled, proof } from './jim-policy-evidence.ts';

const oracleMarker = '2'.repeat(64);

function basicMoves(repetitions: number, phase: PhaseName) {
  return Array.from({ length: repetitions }, () => [{ input: 'l', phase }, { input: 'h', phase }]).flat();
}

function mixedMoves(bytes: number) {
  // Oracle from the four physical anchor blocks and the 25 ASCII deletions in each prior block.
  const positions: PositionProof[] = [
    { anchor: 'midpoint', originalOffset: bytes / 2, liveOffset: bytes / 2, requested: bytes / 2, effective: bytes / 2,
      oracleMarkerDigest: oracleMarker, markerDigest: oracleMarker },
    { anchor: 'start', originalOffset: 0, liveOffset: 0, requested: 0, effective: 0,
      oracleMarkerDigest: oracleMarker, markerDigest: oracleMarker },
    { anchor: 'second-block-seam', originalOffset: 8191, liveOffset: 8166, requested: 8166, effective: 8166,
      oracleMarkerDigest: oracleMarker, markerDigest: oracleMarker },
    { anchor: 'tail', originalOffset: bytes - 128, liveOffset: bytes - 203, requested: bytes - 203, effective: bytes - 203,
      oracleMarkerDigest: oracleMarker, markerDigest: oracleMarker },
  ];
  return [
    ...basicMoves(5, Phase.Warmup).map(move => ({ ...move, position: null })),
    ...positions.flatMap(position => [
      { input: `:byte ${position.liveOffset}\r`, phase: Phase.Positioning, position },
      ...Array.from({ length: 25 }, () => ({ input: '~', phase: Phase.Toggle, position: null })),
      { input: 'l', phase: Phase.Navigation, position: null },
      ...Array.from({ length: 25 }, () => ({ input: 'x', phase: Phase.Deletion, position: null })),
      ...basicMoves(12, Phase.Navigation).map(move => ({ ...move, position: null })),
    ]),
    ...['G', '\u0002', '\u0006', 'h'].map(input => ({ input, phase: Phase.Final, position: null })),
  ];
}

function frame(realm: string, retained: number): RecoveryFrame {
  return { realm, retained, head: 'settled-head', cursor: 0, registerDigest: '1'.repeat(64),
    editedDigest: productToggled, oracleEditedDigest: productToggled, receiptsDigest: '3'.repeat(64), sourceDigest: productSource };
}

function cadenceFixture(index: number, runOrder: number, bytes: number): CadenceEvidence {
  const inputs = Array.from({ length: 75 }, () => ['~', 'l', '~', 'h']).flat();
  const phases = inputs.map(input => input === '~' ? Phase.Toggle : Phase.Navigation);
  const paced = launchFixture({ index, runOrder, bytes, phases: [Phase.ColdImport, ...phases, Phase.Shutdown] });
  for (let slot = 0; slot < inputs.length; slot += 1) {
    const row = paced.report.rows[slot + 1];
    if (!row) continue;
    row.intendedNs = ms + slot * 100 * ms;
    row.dispatchNs = row.intendedNs;
    row.frameNs = row.intendedNs + ms;
    row.decidedNs = row.frameNs;
  }
  const shutdown = paced.report.rows.at(-1);
  if (shutdown) {
    shutdown.dispatchNs = shutdown.intendedNs = 30_001 * ms;
    shutdown.frameNs = shutdown.decidedNs = 30_002 * ms;
  }
  const reopened = launchFixture({ index: index + 1, runOrder, bytes, phases: [Phase.Reopen, Phase.Shutdown] });
  const overload = launchFixture({ index: index + 2, runOrder, bytes,
    phases: [Phase.ColdImport, ...phases.slice(0, 3), Phase.Shutdown] });
  const stalled = overload.report.rows[2], waiting = overload.report.rows[3], settled = overload.report.rows[4];
  if (!stalled || !waiting || !settled) throw new RangeError('missing overload timing fixture');
  Object.assign(stalled, { intendedNs: 101 * ms, dispatchNs: 101 * ms, frameNs: 402 * ms, decidedNs: 402 * ms });
  Object.assign(waiting, { intendedNs: 201 * ms, dispatchNs: 402 * ms, frameNs: 403 * ms, decidedNs: 403 * ms });
  Object.assign(settled, { intendedNs: 403 * ms, dispatchNs: 403 * ms, frameNs: 404 * ms, decidedNs: 404 * ms });
  const overloadCommands = inputs.slice(0, 3).map((input, i) => proof(i + 2, input));
  const overloadRefusal = { intendedNs: 301 * ms, visibleNs: 301 * ms, command: {
    ...proof(5, 'h'), ticks: 0, invocations: 0, invocationBytes: 0, receipt: null, obstruction: Obstruction.Overflow,
  } };
  const overloadWakeNs = [1, 101, 201, 301].map(value => value * ms);
  const before = frame(`cadence-${runOrder}`, 300);
  return { paced, reopened, overload, before, after: { ...before }, overloadRealm: `overload-${runOrder}`,
    commands: inputs.map((input, i) => proof(i + 2, input)), overloadCommands, overloadRefusal, overloadWakeNs, outstandingPeak: 1, outstandingFinal: 0,
    queuedFinal: 0, queuedPeak: 0, wakeNs: inputs.map((_, index) => ms + index * 100 * ms), coalesced: 0, dropped: 0, unmatchedFrames: 0 };
}

function sizeRun(bytes: number, runOrder: number): SizeRun {
  const index = (runOrder - 1) * 15;
  const moves = mixedMoves(bytes);
  const events: MixedCommand[] = moves.map((move, i) => ({ position: move.position, command: proof(i + 2, move.input) }));
  const mixed = launchFixture({ index, runOrder, bytes, phases: [Phase.ColdImport, ...moves.map(move => move.phase), Phase.Shutdown] });
  const reopened = launchFixture({ index: index + 1, runOrder, bytes, phases: [Phase.Reopen, Phase.Shutdown] });
  const before = frame(`mixed-${runOrder}`, 318);
  return {
    corpus: { bytes, allocatedBytes: bytes, regularFile: true, seed: 951, blockBytes: 4096, distinctBlocks: bytes / 4096 - 1,
      generatorVersion: 'fixture/1', digest: productSource, observedDigest: productSource, afterDigest: productSource,
      toggledDigest: productToggled },
    mixed: { mixed, reopened, events, before, after: { ...before } },
    toggleHistory: historyFixture({ firstIndex: index + 2, runOrder, bytes, motion: false }),
    motionHistory: historyFixture({ firstIndex: index + 7, runOrder, bytes, motion: true }),
    cadence: cadenceFixture(index + 12, runOrder, bytes),
  };
}

export function qualificationFixture() {
  const mib = 1024 ** 2;
  const pairs = [[64, 1024], [1024, 64], [64, 1024]];
  const trials = pairs.map((sizes, pair) => ({
    trial: pair + 1, runs: sizes.map((size, order) => sizeRun(size * mib, pair * sizes.length + order + 1)),
  }));
  const evidence: QualificationEvidence = { policy: { ...frozenPolicy }, manifest: { ...manifest, reference: { ...referenceHost } }, trials };
  const pair = trials[0];
  const control = pair?.runs[0], scale = pair?.runs[1];
  if (!control || !scale) throw new RangeError('missing fixture trial pair');
  return { evidence, control, scale };
}

export function resetDurations(launch: Launch, duration: (phase: PhaseName, ordinal: number) => number) {
  let clock = 0;
  for (const row of launch.report.rows) {
    row.dispatchNs = row.intendedNs = clock;
    clock += duration(row.phase, row.ordinal);
    row.frameNs = row.decidedNs = clock;
  }
  const io = launch.report.verification;
  if (io) io.endNs = launch.report.rows[0]?.frameNs ?? 0;
}
