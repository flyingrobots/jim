// Loaded only in the audited Node CLI of a guarded Darwin measurement.
import { ChildProcess } from 'node:child_process';
import { channel } from 'node:diagnostics_channel';
import { writeFileSync } from 'node:fs';
import { dlopen } from 'node:ffi';

const report = process.env['JIM_METRICS_WAIT_RECORD'];
const host = process.env['JIM_METRICS_HOST'];
if (process.platform !== 'darwin' || process.arch !== 'arm64' || !report || !host) throw new RangeError('unsupported Darwin accounting');
const lib = dlopen('/usr/lib/libSystem.B.dylib', { getrusage: { arguments: ['i32', 'pointer'], return: 'i32' } });
const children = new Set<ChildProcess>();
const waited = new Set<ChildProcess>();
let malformed = false;
channel('child_process').subscribe(message => {
  if (typeof message !== 'object' || !message || !('process' in message) || !(message.process instanceof ChildProcess)) {
    malformed = true;
    return;
  }
  const child = message.process;
  children.add(child);
  child.once('exit', (code, signal) => {
    if (code === 0 && signal === null && child.spawnfile === host) waited.add(child);
  });
});
const childrenUsage = -1; // Darwin RUSAGE_CHILDREN
const usageSize = 144; // arm64 struct rusage, two timevals followed by fourteen longs
const maximumResidentOffset = 32; // two 16-byte timevals
process.once('exit', () => {
  const usage = Buffer.alloc(usageSize);
  const ok = lib.functions.getrusage(childrenUsage, usage) === 0;
  const bytes = Number(usage.readBigInt64LE(maximumResidentOffset));
  const [child] = children;
  const complete = !malformed && ok && children.size === 1 && child && waited.has(child);
  const fields = [process.pid, bytes, complete ? 1 : 0, ...Array.from(children, member => member.pid ?? 0)];
  writeFileSync(report, fields.join(' ') + '\n', { flag: 'wx', mode: 0o600 });
  lib.lib.close();
});
