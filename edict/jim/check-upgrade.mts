// Compare two real host binaries in a disposable realm. Never open user data.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PREVIOUS_RELEASE = 'b7ed4c47c7e0ce45a6a0c5c6761740d4746ff191986ac2a0c9907d629c4921fd';
const [, , previous, current] = process.argv;
if (!previous || !current) throw Error('Expected paths to the previous and current host executables');
const directory = mkdtempSync(join(tmpdir(), 'jim-upgrade-'));
const file = join(directory, 'realm.wal');
const open = { requestId: 1, kind: 'open', initialText: 'abc' };
function run(binary: string, key?: object) {
  const frames = key ? [open, key] : [open];
  const input = frames.map(frame => JSON.stringify(frame)).join('\n') + '\n';
  const output = execFileSync(resolve(binary), ['--jim'], {
    cwd: directory, env: { ...process.env, JEDIT_ECHO_WAL_DIR: directory },
    input, encoding: 'utf8', timeout: 30_000,
  });
  const replies = output.trim().split('\n').map(line => JSON.parse(line));
  assert.equal(replies.length, frames.length);
  return replies;
}

try {
  const [genesis] = run(previous);
  const [, committed] = run(previous, {
    requestId: 2, kind: 'key', key: 'x', basis: genesis.basis, sequence: 1, modifiers: 0, composing: false,
  });
  assert.equal(committed.evidence.release, PREVIOUS_RELEASE);
  assert.equal(committed.text, 'bc');
  const prior = readFileSync(file);
  const [refusal] = run(current);
  assert.equal(refusal.kind, 'obstructed');
  assert.equal(refusal.code, 'realm-unavailable');
  assert.deepEqual(readFileSync(file), prior);
  assert.deepEqual(run(previous), [{ ...committed, requestId: 1 }]);
  console.log('Incompatible release refused. Original host recovered the committed receipt.');
} finally {
  rmSync(directory, { recursive: true, force: true });
}
