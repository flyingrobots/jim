import { open } from 'node:fs/promises';
import { guardMacTrial, freezeMacTrial } from './macos.ts';
import { validManifest, evidenceBytes } from './manifest.ts';
import { refusal, Outcome } from './trial.ts';

// The manifest and argv never become shell source. The expected digest is retained
// independently by the caller before the first guarded run.
async function main() {
  const [mode, path, digest] = process.argv.slice(2);
  if (!path || !['freeze', 'run'].includes(mode ?? '')) throw new RangeError('expected freeze FILE or run FILE DIGEST');
  const file = await open(path, 'r');
  let text = '';
  try {
    if (!(await file.stat()).isFile()) throw new RangeError('expected a regular manifest file');
    const buffer = Buffer.alloc(evidenceBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset > evidenceBytes) throw new RangeError('manifest too large');
    text = buffer.toString('utf8', 0, offset);
  } finally { await file.close(); }
  const frozen = await freezeMacTrial(JSON.parse(text));
  if (!validManifest(frozen)) throw new RangeError('invalid manifest');
  if (mode === 'freeze') { console.log(frozen.digest); return; }
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.once('SIGINT', cancel);
  process.once('SIGTERM', cancel);
  try {
    const receipt = await guardMacTrial({ ...frozen, digest: digest ?? '' }, { signal: controller.signal });
    console.log(JSON.stringify(receipt));
    if (receipt.outcome !== Outcome.Completed) process.exitCode = 1;
  } finally {
    process.off('SIGINT', cancel);
    process.off('SIGTERM', cancel);
  }
}
main().catch((error: Error) => { console.log(JSON.stringify(refusal(error.message))); process.exitCode = 1; });
