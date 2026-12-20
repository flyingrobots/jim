// RFC 0002, Jedit text trial v1. The optional compatibility mode measures
// a narrower native host. It cannot certify a portable Ambyte lowering.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const profile = 'jedit.text.trial/1';
const limits = Object.freeze({ document: 64, replacement: 16, history: 64, window: 16, work: 4096 });
const maxFrame = 4096;
const deadlineMs = 15000;
const host = process.env.JEDIT_ECHO_HOST_BIN
  ?? fileURLToPath(new URL('../../../native/jedit-echo-host/target/debug/jedit-echo-host', import.meta.url));
const compatibility = isDeepStrictEqual(process.argv.slice(2), ['--compatibility']);
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const unsupported = Object.freeze({ tag: 'Unsupported' });
const digest = (value) => createHash('sha256').update(value).digest('hex');
const identity = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

function evidenceRoot() {
  const root = process.env.TRIAL_EVIDENCE_DIR;
  if (!root) return mkdtempSync(path.join(tmpdir(), 'echo-trial-'));
  mkdirSync(root, { recursive: true });
  return root;
}

function retain(root, raw, answer = unsupported, cost = 0) {
  const record = JSON.stringify(raw) + '\n';
  const evidence = 'echo-' + digest(record) + '.json';
  writeFileSync(path.join(root, evidence), record);
  return { public: answer, evidence, cost };
}

function stop(root, reason) {
  return retain(root, { profile, reason, requests: 0 });
}

function decoded(hex, bound) {
  if (typeof hex !== 'string' || hex.length > 2 * bound || !/^(?:[a-f0-9]{2})*$/.test(hex)) return null;
  try {
    return decoder.decode(Buffer.from(hex, 'hex'));
  } catch {
    return null;
  }
}

const base = ['op', 'who', 'buffer', 'scope', 'release', 'incarnation'];
const fields = new Map([
  ['import', [...base, 'id', 'hex']],
  ['read', [...base, 'basis', 'start', 'end']],
  ['edit', [...base, 'id', 'basis', 'start', 'end', 'hex']],
  ['restart', ['op']],
]);

function supported(step) {
  const allowed = fields.get(step?.op);
  if (!allowed || !Object.keys(step).every((key) => allowed.includes(key))) return false;
  const { scope = 's', buffer = 'B', who = 'writer', release = 'L1', incarnation = 1 } = step;
  if (scope !== 's' || buffer !== 'B' || release !== 'L1' || incarnation !== 1) return false;
  return who === 'writer' || (who === 'agent' && step.op === 'edit');
}

function requestFor(step, prior, state) {
  if (!supported(step)) return null;
  if (step.op === 'restart') return state.bufferId ? { kind: 'reopen' } : null;
  if (step.op !== 'read') {
    if (typeof step.id !== 'string' || !step.id || state.seen.has(step.id)) return null;
    state.seen.add(step.id);
  }
  if (step.op === 'import') {
    const initialText = decoded(step.hex, limits.document);
    if (initialText === null || state.bufferId) return null;
    return { kind: 'open', bufferKey: 'B', initialText, projectionPath: null, hostBasis: { kind: 'missing' } };
  }
  const { start, end, basis } = step;
  if (![start, end, basis].every((v) => Number.isSafeInteger(v) && v >= 0 && v <= limits.document)) return null;
  const basisHeadId = prior[basis]?.public.revision;
  const length = state.lengths.get(basisHeadId);
  if (length === undefined || end > length || start > end) return null;
  const range = { bufferId: state.bufferId, basisHeadId, startByte: start, endByte: end };
  if (step.op === 'read') {
    if (end - start > limits.window) return null;
    return { kind: 'observe', ...range, maxBytes: limits.window };
  }
  const insertText = decoded(step.hex, limits.replacement);
  if (insertText === null || length - (end - start) + Buffer.byteLength(insertText) > limits.document) return null;
  return { kind: 'replace', ...range, insertText };
}

function project(request, reply, state) {
  if (reply.requestId !== request.requestId) return unsupported;
  if (request.kind === 'observe' && reply.kind === 'observed') {
    if (reply.basisHeadId !== request.basisHeadId || reply.bufferId !== state.bufferId
      || reply.startByte !== request.startByte || reply.endByte !== request.endByte
      || typeof reply.text !== 'string' || Buffer.byteLength(reply.text) !== reply.endByte - reply.startByte
      || !identity(reply.readingId)) return unsupported;
    return { tag: 'Complete', revision: reply.basisHeadId, hex: Buffer.from(reply.text).toString('hex') };
  }
  const opening = request.kind === 'open';
  if (reply.kind !== (opening ? 'opened' : 'applied')) return unsupported;
  if (!identity(reply.receiptId) || !identity(reply.bufferId) || !identity(reply.headId)) return unsupported;
  if (!opening && reply.bufferId !== state.bufferId) return unsupported;
  if (!Number.isSafeInteger(reply.byteLength) || reply.byteLength < 0 || reply.byteLength > limits.document) {
    return unsupported;
  }
  state.bufferId = reply.bufferId;
  state.lengths.set(reply.headId, reply.byteLength);
  return { tag: opening ? 'Imported' : 'Applied', revision: reply.headId, decision: reply.receiptId };
}

// A separate process for every request forces the next step to use the WAL.
// Restart additionally opens that WAL with stdin closed, without any intake.
function invoke(root, state, request) {
  state.wal ??= mkdtempSync(path.join(root, 'wal-'));
  const reopening = request.kind === 'reopen';
  const child = spawnSync(host, [], {
    env: { ...process.env, JEDIT_ECHO_WAL_DIR: state.wal },
    input: reopening ? '' : JSON.stringify(request) + '\n',
    timeout: deadlineMs, maxBuffer: maxFrame, encoding: 'utf8',
  });
  const raw = { profile, executor: 'native-compatibility', request, exit: child.status };
  if (child.error || child.status !== 0) {
    return retain(root, { ...raw, reason: child.error?.code ?? 'host-failed', stderr: child.stderr });
  }
  if (reopening && child.stdout === '') return retain(root, raw, { tag: 'Ready' });
  const response = JSON.parse(child.stdout);
  const cost = Buffer.byteLength(child.stdout);
  return retain(root, { ...raw, response }, project(request, response, state), cost);
}

function run(input) {
  const root = evidenceRoot();
  if (input.profile !== profile || !isDeepStrictEqual(input.limits, limits)
    || !Array.isArray(input.steps) || input.steps.length > limits.history) {
    return { steps: [stop(root, 'unsupported-profile')] };
  }
  if (!compatibility) return { steps: [stop(root, 'portable-lowering-unavailable')] };
  const state = { lengths: new Map(), seen: new Set() };
  const steps = [];
  for (const step of input.steps) {
    const request = requestFor(step, steps, state);
    const record = request
      ? invoke(root, state, { requestId: steps.length + 1, ...request })
      : stop(root, 'unsupported-step');
    steps.push(record);
    if (record.public === unsupported) break;
  }
  return { steps };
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
