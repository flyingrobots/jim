import { renderDelayMs } from './jim-metrics-delay.ts';
import { spawn } from 'node:child_process';
import { setTimeout } from 'node:timers/promises';

if (!process.stdin.isTTY || !process.stdout.isTTY) process.exit(2);
// This fixture's single /bin/cat process never forks. Its exit supplies the
// kernel's complete RUSAGE_CHILDREN high-water mark for precisely one host.
const host = spawn('/bin/cat', [], { stdio: ['pipe', 'pipe', 'ignore'] });
if (process.argv[2] === 'extra-child') spawn('/usr/bin/true', [], { stdio: 'ignore' });
process.stdin.setRawMode(true);
process.stdin.once('data', (input: Buffer) => host.stdin.end(input));
host.stdout.once('data', async key => {
  process.stdout.write('frame:' + key);
  await setTimeout(renderDelayMs);
  process.stdout.write('!');
  process.stdin.destroy();
});
process.stdout.write('READY');
