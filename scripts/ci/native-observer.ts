import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { ObserverReport, packagesSha256, WITNESS } from './native-trace.ts';

const TIMEOUT_MS = 30_000;
const OPEN = { kind: 'open', initialText: 'abc' };
const LEGACY = { kind: 'replace', startByte: 0, endByte: 1, insertText: '' };
const FLAGS = ['--jim'];

function launch(binary: string, cwd: string, flags: string[], frames: object[]) {
  const input = frames.map((frame, index) => JSON.stringify({ requestId: index + 1, ...frame })).join('\n') + '\n';
  const result = spawnSync(binary, flags, {
    input, cwd, encoding: 'utf8', timeout: TIMEOUT_MS, killSignal: 'SIGKILL',
    env: { ...process.env, JEDIT_ECHO_WAL_DIR: join(cwd, 'realm') },
  });
  if (result.error || result.signal) throw Error('Echo host unavailable');
  return result;
}

function exchange(binary: string, dir: string, ...frames: object[]) {
  const { stdout, status } = launch(binary, dir, FLAGS, frames);
  const replies = stdout.split('\n');
  if (status !== 0 || replies.pop() !== '' || replies.length !== frames.length) throw Error('Invalid Echo host frames');
  return replies.map(line => JSON.parse(line));
}

export function observe(path: string) {
  const binary = resolve(path);
  const packages = packagesSha256();
  const dir = mkdtempSync(join(tmpdir(), 'jim-gate-'));
  try {
    const refused = launch(binary, dir, [], [LEGACY]);
    if (refused.status !== 1 || refused.stdout || !refused.stderr.includes('expected --jim') || readdirSync(dir).length) {
      throw Error('Missing explicit legacy dispatcher refusal');
    }
    const genesis = ObserverReport.shape.initial.parse(exchange(binary, dir, OPEN)[0]);
    const key = { kind: 'key', sequence: 1, basis: genesis.basis, key: 'x', modifiers: 0, composing: false };
    const [initial, legacy, patch, committed] = exchange(binary, dir, OPEN, LEGACY, { ...key, patch: [] }, key);
    if (!isDeepStrictEqual(genesis, initial)) throw Error('Jim genesis differs');
    const [recovered] = exchange(binary, dir, OPEN);
    return ObserverReport.parse({
      ok: true, corridor: WITNESS, packagesSha256: packages, noDispatcher: true,
      initial, legacy, patch, committed, recovered,
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
