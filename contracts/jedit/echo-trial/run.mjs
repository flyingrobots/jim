// RFC 0002 requires a portable lowering. Record a refusal without opening a host.
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

const profile = 'jedit.text.trial/1';
const limits = Object.freeze({ document: 64, replacement: 16, history: 64, window: 16, work: 4096 });
const maxFrame = 4096;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const unsupported = Object.freeze({ tag: 'Unsupported' });
const digest = (value) => createHash('sha256').update(value).digest('hex');
// The comparison runner verifies the whole inventory before launching a driver.
// Recheck the selected decision bytes here. Neither digest is an Echo executable.
const portable = 'sha256:4b79fc725aa8ccb555e4ef2690f81a29d2957083e4a871a94fa69b818e61a188';
const core = 'sha256:3680f8ff958166d1f673e9d1155344773c0c7ca872415887e85ffd253954462b';
const recipe = 'b1768374423162e19d065a9fdaed8c2230b9a6ce1b44fda6aedcfc30f201d49f';

function matchesDecision(env) {
  if (!env.TRIAL_RECIPE || env.TRIAL_RECIPE_SHA256 !== recipe) return false;
  const program = path.join(path.dirname(env.TRIAL_RECIPE), 'core.cbor');
  try {
    return digest(readFileSync(env.TRIAL_RECIPE)) === recipe
      && 'sha256:' + digest(readFileSync(program)) === core;
  } catch {
    return false;
  }
}

function selectApplication(root, env) {
  if (env.TRIAL_PORTABLE_DIGEST === undefined) return stop(root, 'portable-lowering-unavailable');
  if (env.TRIAL_PORTABLE_DIGEST !== portable) return stop(root, 'portable-release-mismatch');
  if (!matchesDecision(env)) return stop(root, 'portable-artifact-mismatch');
  return stop(root, 'missing-live-authority-head-and-verdict-settlement', {
    portable, core, executable: null,
  });
}


function evidenceRoot() {
  const root = process.env.TRIAL_EVIDENCE_DIR;
  if (!root) return mkdtempSync(path.join(tmpdir(), 'echo-trial-'));
  mkdirSync(root, { recursive: true });
  return root;
}

function stop(root, reason, detail = {}) {
  const record = JSON.stringify({ profile, reason, requests: 0, ...detail }) + '\n';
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
  return { steps: [selectApplication(root, process.env)] };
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
