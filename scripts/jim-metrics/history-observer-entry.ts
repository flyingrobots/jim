// This entry lives beside the sealed build in the same relative layout used in this repository.
import { isAbsolute } from 'node:path';
import { realpathSync } from 'node:fs';
import { observeHost } from './history-observer-capture.ts';
import { observerDirectoryKey, observerEpochKey, PrivateRecords, recordNames, requireObservation } from './history-observer-records.ts';
import { observeSource } from './history-observer-source.ts';

const source = process.argv[2];
const directory = process.env[observerDirectoryKey];
const epoch = process.env[observerEpochKey];
const host = process.env['JIM_METRICS_HOST'];
requireObservation(process.argv.length === 3 && !!source && isAbsolute(source) && realpathSync(source) === source);
requireObservation(!!directory && !!epoch && /^[0-9]{1,24}$/.test(epoch) && !!host && isAbsolute(host));
const records = new PrivateRecords(directory);
let failed = false;
const status = {
  inspect(action: () => void) {
    if (failed) return;
    try { action(); } catch {
      failed = true;
      try { records.write(recordNames.fault, { failed }); } catch { /* Missing completion also invalidates evidence. */ }
    }
  },
};
const finishSource = observeSource(source, epoch, records, status);
const finishHost = observeHost(host, records, status);
process.once('exit', () => status.inspect(() => { finishSource(); finishHost(); }));
await import(new URL('../../dist/main.js', import.meta.url).href);
