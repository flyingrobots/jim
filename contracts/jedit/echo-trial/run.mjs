// RFC 0002 requires a portable lowering. Record a refusal without opening a host.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const profile = 'jedit.text.trial/1';
const limits = Object.freeze({ document: 64, replacement: 16, history: 64, window: 16, work: 4096 });
const maxFrame = 4096;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const unsupported = Object.freeze({ tag: 'Unsupported' });
const digest = (value) => createHash('sha256').update(value).digest('hex');

function evidenceRoot() {
  const root = process.env.TRIAL_EVIDENCE_DIR;
  if (!root) return mkdtempSync(path.join(tmpdir(), 'echo-trial-'));
  mkdirSync(root, { recursive: true });
  return root;
}

function stop(root, reason) {
  const record = JSON.stringify({ profile, reason, requests: 0 }) + '\n';
  const evidence = 'echo-' + digest(record) + '.json';
  writeFileSync(path.join(root, evidence), record);
  return { public: unsupported, evidence, cost: 0 };
}

function run(input) {
  const root = evidenceRoot();
  if (input.profile !== profile || !isDeepStrictEqual(input.limits, limits)
    || !Array.isArray(input.steps) || input.steps.length > limits.history) {
    return { steps: [stop(root, 'unsupported-profile')] };
  }
  return { steps: [stop(root, 'portable-lowering-unavailable')] };
}

try {
  let bytes = 0;
  const chunks = [];
  for await (const part of process.stdin) {
    bytes += part.length;
    if (bytes > maxFrame * limits.history) throw new RangeError();
    chunks.push(part);
  }
  const result = run(JSON.parse(decoder.decode(Buffer.concat(chunks))));
  process.stdout.write(JSON.stringify(result) + '\n');
} catch (error) {
  process.stderr.write(JSON.stringify({ event: 'echo-trial-error', error: error.code ?? error.name }) + '\n');
  process.exitCode = 1;
}
