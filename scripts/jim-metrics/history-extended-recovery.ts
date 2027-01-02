import { imageMetadata, proposalMetadata, requireLedger, walFormat } from './wal-metadata.ts';
import type { MetadataFile } from './wal-metadata.ts';
import type { LedgerTerminal } from './history-ledger.ts';
import type { HistoryAccounting } from './qualification-history-types.ts';

interface Accepted {
  invocationBytes: number; recordId: string | null; attempt: string; receipt: string; accounting: HistoryAccounting;
}

// Echo has reopened the image. Cross-check its terminal stamp against the extra
// proposal, and every old ordered proposal against the measured live barriers.
export function extendedRecovery(file: MetadataFile, genesis: string, prefix: readonly Accepted[], terminal: LedgerTerminal) {
  const header = imageMetadata(file);
  requireLedger(header.genesis === genesis, 'changed recovery genesis');
  const recordIds: string[] = [];
  let offset: number = walFormat.header;
  let realm: string | null = null;
  let work = 0;
  for (const [index, accepted] of prefix.entries()) {
    const record = proposalMetadata(file, offset, index, offset + accepted.invocationBytes + walFormat.framing);
    requireLedger(record.attempt === accepted.attempt && record.recordId === accepted.recordId
      && (realm === null || realm === record.realm), 'changed acknowledged proposal');
    offset = record.next;
    realm = record.realm;
    work += record.evaluatedActions;
    recordIds.push(record.recordId);
  }
  const extra = proposalMetadata(file, offset, prefix.length, header.end);
  requireLedger((realm === null || realm === extra.realm) && extra.attempt === terminal.attempt && !recordIds.includes(extra.recordId)
    && prefix.every(row => row.attempt !== extra.attempt && row.receipt !== terminal.receipt), 'unbound additional proposal');
  recordIds.push(extra.recordId);
  const writes = prefix.at(-1)?.accounting.cumulativeLogicalWrites ?? walFormat.genesisImage;
  const recovery = { recordIds, replayedRecords: recordIds.length, derivedGenesisExecutions: work + extra.evaluatedActions,
    accounting: { walBytes: file.bytes, cumulativeLogicalWrites: writes + file.bytes } };
  return { recovery, extension: { acknowledged: prefix.length, observed: recordIds.length, recordId: extra.recordId,
    attempt: extra.attempt, receipt: terminal.receipt, invocationBytes: extra.invocationBytes } };
}
