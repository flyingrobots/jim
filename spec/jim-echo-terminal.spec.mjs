import { isolatedCli } from './jim-install.mjs';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { closeSync, mkdtempSync, openSync, readFileSync, readdirSync, rmSync, watch, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';

const host = resolve(process.env.JEDIT_ECHO_HOST_BIN ?? 'native/jedit-echo-host/target/debug/jedit-echo-host');
const cli = resolve('dist/main.js');
const timeout = 90_000;
const open = '{"requestId":1,"kind":"open","initialText":"abc"}';
const ctrlC = '\x03';

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-terminal-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  return cwd;
}

// One physical key after each visible reply. Leave stdin open on Ctrl-C
// or obstruction so a successful exit cannot be attributed to EOF.
async function terminal(cwd, file, keys = []) {
  const child = spawn(process.execPath, [cli, file], {
    cwd, env: { JEDIT_ECHO_HOST_BIN: join(cwd, 'nonexistent') }, timeout, killSignal: 'SIGKILL',
  });
  const replies = [];
  let stderr = '';
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => {
    const next = keys[replies.length];
    replies.push(line);
    if (next != null) child.stdin.write(next);
    else if (keys.length === 0) child.stdin.end();
  });
  const [status, signal] = await once(child, 'close');
  assert.equal(signal, null, stderr);
  assert.equal(stderr, '');
  return { status, replies: replies.map(line => JSON.parse(line)) };
}

test('the CLI renders two committed edits and reopens the same file without exporting it', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'one'), 'abc');
  writeFileSync(join(cwd, 'two'), 'abc');
  const run = await terminal(cwd, 'one', ['x', 'x', ctrlC]);
  assert.equal(run.status, 0, JSON.stringify(run.replies));
  assert.deepEqual(run.replies.map(r => [r.kind, r.requestId, r.sequence, r.text, r.register]), [
    ['projection', 1, 0, 'abc', ''],
    ['projection', 2, 1, 'bc', 'a'],
    ['projection', 3, 2, 'c', 'b'],
  ]);
  const [initial, first, last] = run.replies;
  assert.notEqual(first.evidence.receipt, last.evidence.receipt);
  assert.equal(readFileSync(join(cwd, 'one'), 'utf8'), 'abc');
  assert.deepEqual(await terminal(cwd, './one'), { status: 0, replies: [{ ...last, requestId: 1 }] });
  const other = await terminal(cwd, 'two');
  assert.equal(other.status, 0);
  assert.equal(other.replies.length, 1);
  assert.equal(other.replies[0].sequence, 0);
  assert.equal(other.replies[0].text, initial.text);
  assert.notEqual(other.replies[0].basis, initial.basis);
});

for (const [name, input, id] of [
  ['unsupported key', 'q', 2],
  ['bracketed paste', '\x1b[200~xx\x1b[201~', 0],
]) {
  test(`the CLI obstructs ${name} without a speculative projection or a durable edit`, async t => {
    const cwd = workspace(t);
    writeFileSync(join(cwd, 'one'), 'abc');
    const run = await terminal(cwd, 'one', [input]);
    assert.equal(run.status, 1);
    assert.deepEqual(run.replies.map(r => [r.kind, r.requestId]), [['projection', 1], ['obstructed', id]]);
    assert.equal(run.replies[0].text, 'abc');
    assert.deepEqual(await terminal(cwd, 'one'), { status: 0, replies: [run.replies[0]] });
  });
}

function native(cwd, input, env) {
  return nativeWith(['--jim'], { cwd, input, env });
}

function nativeWith(args, options) {
  const result = spawnSync(host, args, { ...options, timeout, encoding: 'utf8', killSignal: 'SIGKILL' });
  assert.ifError(result.error);
  assert.equal(result.signal, null);
  return result;
}

test('the Jim process requires an explicit authority directory', t => {
  const cwd = workspace(t);
  const result = native(cwd, open + '\n', {});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).code, 'jim-wal-required');
  assert.deepEqual(readdirSync(cwd), []);
});

test('the Jim process rejects extra arguments without starting the workspace host', t => {
  const cwd = workspace(t);
  // A valid request is on offer, from a file: writing to a pipe would race the refusal's early exit.
  const request = join(workspace(t), 'request');
  writeFileSync(request, `${open}\n`);
  const stdin = openSync(request, 'r');
  t.after(() => closeSync(stdin));
  const result = nativeWith(['--jim', 'extra'], { cwd, env: {}, stdio: [stdin, 'pipe', 'pipe'] });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
  assert.deepEqual(readdirSync(cwd), []);
});

test('invalid frames cannot open a realm and the oversized tail is drained before the next request', t => {
  const cwd = workspace(t);
  const invalid = 'invalid-protocol-request';
  const incomplete = 'incomplete-or-oversized-frame';
  const result = native(cwd, [
    '{"kind":"open","requestId":1,"initialText":"abc"}',
    '{"requestId":2,"requestId":3,"kind":"open","initialText":"abc"}',
    open + ' '.repeat(32 * 1024),
    '{"requestId":4,"kind":"open","initialText":"abc","patch":[]}',
    open,
  ].join('\n'), { JEDIT_ECHO_WAL_DIR: join(cwd, 'realm') });
  assert.equal(result.status, 0, result.stderr);
  const replies = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies.map(r => [r.requestId, r.kind, r.code]), [
    [0, 'obstructed', invalid],
    [2, 'obstructed', invalid],
    [1, 'obstructed', incomplete],
    [4, 'obstructed', invalid],
    [1, 'obstructed', incomplete],
  ]);
  assert.deepEqual(readdirSync(cwd), []);
});

for (const frame of [1, 2]) {
  test(`Ctrl-C exits during a stalled host exchange on frame ${frame}`, async t => {
    const cwd = workspace(t);
    const binary = join(cwd, 'delayed');
    writeFileSync(join(cwd, 'one'), 'abc');
    const initial = {
      requestId: 1, kind: 'projection', text: 'abc', cursor: 0, register: '', pending: '',
      mode: 'normal', sequence: 0, basis: 'a'.repeat(64), evidence: null,
    };
    writeFileSync(binary, `#!${process.execPath}
require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
  if (JSON.parse(line).requestId === ${frame}) require('node:fs').writeFileSync('waiting', 'ready');
  else console.log(JSON.stringify(${JSON.stringify(initial)}));
});
`, { mode: 0o755 });
    const marker = join(cwd, 'waiting');
    writeFileSync(marker, '');
    const watcher = watch(marker);
    t.after(() => watcher.close());
    const child = spawn(process.execPath, [isolatedCli(t, binary), 'one'], {
      cwd, env: { JEDIT_ECHO_HOST_BIN: process.execPath }, timeout: 5000, killSignal: 'SIGKILL',
    });
    let interrupted = false;
    watcher.on('change', () => {
      if (interrupted) return;
      interrupted = true;
      child.stdin.write(ctrlC);
    });
    const replies = [];
    createInterface({ input: child.stdout }).on('line', line => {
      replies.push(JSON.parse(line));
      child.stdin.write('x');
    });
    const result = await once(child, 'close');
    assert.equal(interrupted, true);
    assert.deepEqual(result, [0, null]);
    assert.deepEqual(replies, frame === 1 ? [] : [initial]);
  });
}

test('a literal tilde changes case through the CLI and reopens without exporting', async t => {
  const cwd = workspace(t);
  const file = join(cwd, 'two-equal');
  writeFileSync(file, 'aA');
  const result = await terminal(cwd, file, ['~', ctrlC]);
  assert.equal(result.status, 0, JSON.stringify(result.replies));
  const [initial, applied] = result.replies;
  assert.equal(initial.text, 'aA');
  assert.equal(applied.text, 'AA');
  assert.equal(applied.register, 'a');
  assert.equal(applied.evidence.edit.resultEnd, 1);
  assert.equal(readFileSync(file, 'utf8'), 'aA');
  assert.deepEqual(await terminal(cwd, file), { status: 0, replies: [{ ...applied, requestId: 1 }] });
});

test('the terminal repeats after restart and changes the source only on a new explicit operator', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'repeat'), 'abC');
  const first = await terminal(cwd, 'repeat', ['~', ctrlC]);
  assert.equal(first.status, 0);
  const next = await terminal(cwd, 'repeat', ['.', 'x', '.', ctrlC]);
  assert.equal(next.status, 0, JSON.stringify(next.replies));
  const [reopened, toggled, erased, repeated] = next.replies;
  assert.equal(reopened.text, 'AbC');
  assert.equal(toggled.text, 'abC');
  assert.equal(toggled.evidence.repeat.receipt, first.replies[1].evidence.receipt);
  assert.equal(toggled.why.intent, 'toggle-case');
  assert.equal(toggled.why.basis, reopened.basis);
  assert.equal(erased.text, 'bC');
  assert.equal(repeated.text, 'C');
  assert.equal(repeated.evidence.repeat.receipt, erased.evidence.receipt);
  assert.equal(readFileSync(join(cwd, 'repeat'), 'utf8'), 'abC');
});

test('dot explains one source against successive available and empty targets', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'dots'), 'ab');
  const run = await terminal(cwd, 'dots', ['x', '.', '.']);
  const [, source, applied, blocked] = run.replies;
  assert.equal(run.status, 1);
  assert.equal(applied.text, '');
  assert.equal(blocked.code, 'key-obstructed');
  assert.equal(source.why, undefined);
  const common = { intent: 'erase', sourceReceipt: source.evidence.receipt };
  assert.deepEqual(applied.why, {
    ...common, basis: source.basis, outcome: 'resolved', target: { start: 0, end: 1 },
  });
  assert.deepEqual(blocked.why, {
    ...common, basis: applied.basis, outcome: 'blocked', target: null, reason: 'empty-buffer',
  });
  assert.equal(blocked.evidence, undefined);
});

test('a dot without history reports the missing source', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'fresh'), 'a');
  const [view, blocked] = (await terminal(cwd, 'fresh', ['.'])).replies;
  assert.deepEqual(blocked.why, {
    intent: null, sourceReceipt: null, basis: view.basis, outcome: 'blocked', target: null, reason: 'missing-source',
  });
});

function recordedBuffer(replies) {
  const input = replies.map(reply => JSON.stringify(reply)).join('\n');
  const result = spawnSync(process.execPath, ['scripts/jedit-buffer-mode-witness.mts', '--json', 'notes'], {
    input, encoding: 'utf8', timeout,
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout).buffer;
}

test('the report accepts a recorded successful dot and its successor obstruction', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'repeat-report'), 'ab');
  const { replies } = await terminal(cwd, 'repeat-report', ['x', '.', '.']);
  const [, , applied, blocked] = replies;
  assert.equal(applied.why.outcome, 'resolved');
  assert.equal(blocked.why.outcome, 'blocked');
  const success = recordedBuffer(replies.slice(0, 3));
  assert.equal(success.basis, applied.basis);
  assert.equal(success.retainedRefs.receipt, applied.evidence.receipt);
  assert.equal(success.obstruction, null);
  assert.deepEqual(recordedBuffer(replies), { ...success, obstruction: blocked.code });
});

test('the report accepts a recorded dot without a source', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'missing-report'), 'a');
  const { replies } = await terminal(cwd, 'missing-report', ['.']);
  const [initial, blocked] = replies;
  assert.equal(blocked.why.reason, 'missing-source');
  const buffer = recordedBuffer(replies);
  assert.equal(buffer.basis, initial.basis);
  assert.equal(buffer.obstruction, blocked.code);
  assert.equal(buffer.retainedRefs, null);
});

test('single physical keys record and replay two semantic entries through the CLI', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'one'), 'abc');
  const recorded = await terminal(cwd, 'one', ['\x04', '\x14', ctrlC]);
  assert.equal(recorded.status, 0, JSON.stringify(recorded.replies));
  assert.equal(recorded.replies.at(-1).text, 'Bc');
  const played = await terminal(cwd, 'one', ['@', ctrlC]);
  assert.equal(played.status, 0, JSON.stringify(played.replies));
  const last = played.replies.at(-1);
  assert.equal(last.text, 'C');
  assert.equal(last.script.applied, 2);
  assert.equal(last.script.obstructed, null);
  assert.equal(last.script.transitions[1].receipt, last.evidence.receipt);
  assert.deepEqual(await terminal(cwd, 'one'), { status: 0, replies: [{ ...last, requestId: 1 }] });
  assert.equal(readFileSync(join(cwd, 'one'), 'utf8'), 'abc');
});

test('retrying a second-entry stop returns the retained prefix through the CLI', async t => {
  const cwd = workspace(t);
  writeFileSync(join(cwd, 'retry'), 'ab1');
  const run = await terminal(cwd, 'retry', ['\x04', '\x14', '@', '@', ctrlC]);
  const [, , , stopped, retry] = run.replies;
  assert.equal(stopped.script.obstructed.entry, 2);
  assert.equal(stopped.text, '1');
  assert.deepEqual(retry, { ...stopped, requestId: 5 });
  assert.equal(run.status, 0);
});
