import { spawnSync } from 'node:child_process';
import { closeSync, mkdtempSync, openSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { DIGEST, ObserverReport, packagesSha256, WITNESS } from './native-trace.ts';

const TIMEOUT_MS = 30_000;
const OPEN = { kind: 'open', initialText: 'abc' };
const WORKSPACE_OPEN = { ...OPEN, bufferKey: 'witness.txt', projectionPath: null, hostBasis: { kind: 'missing' } };
const FLAGS = ['--jim'];

// The host may exit before it reads a request, so requests come from a file: a pipe would break.
function launch(binary: string, cwd: string, flags: string[], frames: object[]) {
  const requests = join(mkdtempSync(join(dirname(cwd), 'requests-')), 'frames');
  writeFileSync(requests, frames.map((frame, index) => JSON.stringify({ requestId: index + 1, ...frame })).join('\n') + '\n');
  const stdin = openSync(requests, 'r');
  try {
    return run(binary, cwd, flags, stdin);
  } finally {
    closeSync(stdin);
  }
}

function run(binary: string, cwd: string, flags: string[], stdin: number) {
  const result = spawnSync(binary, flags, {
    stdio: [stdin, 'pipe', 'pipe'], cwd, encoding: 'utf8', timeout: TIMEOUT_MS, killSignal: 'SIGKILL',
    env: { ...process.env, JEDIT_ECHO_WAL_DIR: join(cwd, 'realm') },
  });
  if (result.error || result.signal) throw Error('Echo host unavailable');
  return result;
}

function exchange(binary: string, dir: string, flags: string[], ...frames: object[]) {
  const { stdout, status } = launch(binary, dir, flags, frames);
  const replies = stdout.split('\n');
  if (status !== 0 || replies.pop() !== '' || replies.length !== frames.length) throw Error('Invalid Echo host frames');
  return replies.map(line => JSON.parse(line));
}

// Each workspace request starts a fresh process against the same WAL.
// Pass the exact accepted edit to --jim below, where it must be refused.
function workspaceReplay(binary: string, dir: string) {
  const request = (frame: object) => exchange(binary, dir, [], frame)[0];
  const opened = z.object({
    kind: z.literal('opened'), requestId: z.literal(1), bufferId: DIGEST, headId: DIGEST, byteLength: z.literal(3),
  }).parse(request(WORKSPACE_OPEN));
  const replace = {
    kind: 'replace', bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: '',
  };
  const applied = z.object({
    kind: z.literal('applied'), requestId: z.literal(1), bufferId: z.literal(opened.bufferId),
    headId: DIGEST, byteLength: z.literal(2), receiptId: DIGEST, commitId: DIGEST, packageSha256: DIGEST,
  }).parse(request(replace));
  const read = z.object({
    kind: z.literal('observed'), requestId: z.literal(1), bufferId: z.literal(opened.bufferId),
    basisHeadId: z.literal(applied.headId), text: z.literal('bc'), startByte: z.literal(0), endByte: z.literal(2),
    commitHash: z.literal(applied.commitId), readingId: DIGEST,
  }).parse(request({
    kind: 'observe', bufferId: opened.bufferId, basisHeadId: applied.headId, startByte: 0, endByte: 2, maxBytes: 2,
  }));
  return {
    replace,
    evidence: {
      bufferId: opened.bufferId, initialHeadId: opened.headId, headId: applied.headId, receiptId: applied.receiptId,
      commitId: applied.commitId, readingId: read.readingId, packageSha256: applied.packageSha256,
    },
  };
}

export function observe(path: string) {
  const binary = resolve(path);
  const packages = packagesSha256();
  const root = mkdtempSync(join(tmpdir(), 'jim-gate-'));
  try {
    const dir = mkdtempSync(join(root, 'direct-'));
    const refused = launch(binary, dir, [...FLAGS, 'extra'], [WORKSPACE_OPEN]);
    if (refused.status !== 1 || refused.stdout || !refused.stderr.includes('expected --jim') || readdirSync(dir).length) {
      throw Error('Unexpected host dispatch with extra arguments');
    }
    const workspace = workspaceReplay(binary, mkdtempSync(join(root, 'workspace-')));
    const genesis = ObserverReport.shape.initial.parse(exchange(binary, dir, FLAGS, OPEN)[0]);
    const key = { kind: 'key', sequence: 1, basis: genesis.basis, key: 'x', modifiers: 0, composing: false };
    const [initial, legacy, patch, committed] = exchange(binary, dir, FLAGS, OPEN, workspace.replace, { ...key, patch: [] }, key);
    if (!isDeepStrictEqual(genesis, initial)) throw Error('Jim genesis differs');
    const [recovered] = exchange(binary, dir, FLAGS, OPEN);
    return ObserverReport.parse({
      ok: true, corridor: WITNESS, packagesSha256: packages, workspace: { ...workspace.evidence, isolated: true },
      initial, legacy, patch, committed, recovered,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
