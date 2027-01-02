import type { CommandProof, Launch, Manifest, PolicyDeclaration } from './qualification-contract.ts';

export const historyCheckpoints = Object.freeze([10, 100, 300, 318]);
export const HistoryMode = Object.freeze({ Toggle: 'toggle', Motion: 'motion' });
export type HistoryModeName = typeof HistoryMode[keyof typeof HistoryMode];

export interface HistoryState {
  retained: number;
  head: string;
  bytes: number;
  cursor: number;
  sourceDigest: string;
  editedDigest: string;
  registerDigest: string;
}

export interface HistoryAccounting {
  walBytes: number;
  cumulativeLogicalWrites: number;
}

export interface HistoryEntry {
  command: CommandProof;
  predecessor: string | null;
  recordId: string | null;
  state: HistoryState | null;
  accounting: HistoryAccounting | null;
}

export interface RecoveredHistory {
  state: HistoryState;
  accounting: HistoryAccounting;
  replayedRecords: number;
  recordIds: readonly string[];
  derivedGenesisExecutions: number;
}

export interface HistoryLaunch {
  launch: Launch;
  realm: string;
  recovered: RecoveredHistory;
  entries: readonly HistoryEntry[];
}

export interface HistoryEvidence {
  realm: string;
  launches: readonly HistoryLaunch[];
  stopped?: true;
  failureRecovery?: HistoryLaunch;
}

export interface LegacyHistoryEvidence extends HistoryEvidence {
  policy: PolicyDeclaration;
  manifest: Manifest;
}
