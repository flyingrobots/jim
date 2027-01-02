import { lstatSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
  exchangeRecord, finishRecord, observerDirectoryKey, observerEpochKey, PrivateRecords, recordNames,
  requireObservation, rowName, sourceRecord,
} from './history-observer-records.ts';

export class HistoryObservation {
  private readonly records: PrivateRecords;
  private readonly epoch: string;
  private count = 0;
  private writer: number | null = null;
  constructor(directory: string, epochNs: string) {
    this.records = new PrivateRecords(directory);
    this.epoch = epochNs;
    requireObservation(/^[0-9]{1,24}$/.test(epochNs) && readdirSync(directory).length === 0);
  }
  environment(): Record<string, string> {
    return { [observerDirectoryKey]: this.records.directory, [observerEpochKey]: this.epoch };
  }
  private healthy() {
    const stat = lstatSync(join(this.records.directory, recordNames.fault), { throwIfNoEntry: false });
    requireObservation(stat === undefined);
  }
  next() {
    this.healthy();
    const ordinal = this.count + 1;
    const record = this.records.read(rowName(ordinal), exchangeRecord);
    requireObservation(record.ordinal === ordinal && (this.writer === null || record.writer === this.writer));
    this.count = ordinal;
    this.writer = record.writer;
    const { writer, requestBasis, requestSequence, reply } = record;
    return { writer, requestBasis, requestSequence, reply };
  }
  private source() {
    const data = this.records.read(recordNames.source, sourceRecord);
    requireObservation(data.epoch === this.epoch);
    return data;
  }
  verification() {
    const { beginNs, endNs, readBytes } = this.source();
    return { beginNs, endNs, readBytes };
  }
  sourceDigest() { return this.source().digest; }
  finish() {
    this.healthy();
    const record = this.records.read(recordNames.complete, finishRecord);
    requireObservation(record.count === this.count && record.writer === this.writer);
  }
}
