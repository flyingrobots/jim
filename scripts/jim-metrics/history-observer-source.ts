import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { PrivateRecords, recordNames, requireObservation, sourceRecord, sourceText } from './history-observer-records.ts';

export interface ObserverStatus { inspect(action: () => void): void }

// Bind the named ESM fs exports used by the unmodified terminal adapter. Every call
// reaches the original function exactly once, with the original receiver and arguments.
export function observeSource(path: string, epoch: string, records: PrivateRecords, status: ObserverStatus) {
  const origin = BigInt(epoch);
  const now = () => Number(process.hrtime.bigint() - origin);
  let descriptor: number | null = null;
  let opened = false, recorded = false;
  let beginNs = 0, readBeginNs = 0, readEndNs = 0;
  let digest = '';
  fs.openSync = new Proxy(fs.openSync, {
    apply(target, receiver, args) {
      const match = args[0] === path;
      const start = match ? now() : 0;
      const result: number = Reflect.apply(target, receiver, args);
      if (match) status.inspect(() => {
        requireObservation(!opened && args[1] === (fs.constants.O_RDONLY | fs.constants.O_NONBLOCK));
        opened = true;
        descriptor = result;
        beginNs = start;
      });
      return result;
    },
  });
  fs.readSync = new Proxy(fs.readSync, {
    apply(target, receiver, args) {
      const match = descriptor !== null && args[0] === descriptor;
      const start = match ? now() : 0;
      const count: number = Reflect.apply(target, receiver, args);
      if (match) {
        const end = now();
        status.inspect(() => {
          const buffer = args[1];
          requireObservation(!digest && args.length === 2 && Buffer.isBuffer(buffer) && count === Buffer.byteLength(sourceText));
          const data = buffer.subarray(0, count);
          requireObservation(data.equals(Buffer.from(sourceText)));
          digest = createHash('sha256').update(data).digest('hex');
          readBeginNs = start;
          readEndNs = end;
        });
      }
      return count;
    },
  });
  fs.closeSync = new Proxy(fs.closeSync, {
    apply(target, receiver, args) {
      const match = descriptor !== null && args[0] === descriptor;
      Reflect.apply(target, receiver, args);
      if (match) {
        const endNs = now();
        descriptor = null;
        status.inspect(() => {
          const data = { epoch, beginNs, readBeginNs, readEndNs, endNs, readBytes: Buffer.byteLength(sourceText), digest };
          records.write(recordNames.source, sourceRecord.parse(data));
          recorded = true;
        });
      }
    },
  });
  syncBuiltinESMExports();
  return () => requireObservation(recorded && descriptor === null);
}
