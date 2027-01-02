import { setTimeout } from 'node:timers/promises';

if (!process.stdin.isTTY || !process.stdout.isTTY) process.exit(2);
const delayMs = Number(process.argv[2]);
process.stdin.setRawMode(true);
process.stdin.once('data', async (key: Buffer) => {
  process.stdout.write('frame:' + key);
  await setTimeout(delayMs);
  process.stdout.write('!');
  process.stdin.destroy();
});
process.stdout.write('READY');
