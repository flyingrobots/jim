import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import test from 'node:test';

const host = resolve(process.env.JEDIT_ECHO_HOST_BIN ?? 'native/jedit-echo-host/target/debug/jedit-echo-host');
const open = { kind: 'open', initialText: 'abc' };
const frame = (body, index) => JSON.stringify({ requestId: index + 1, ...body });
const key = (view) => ({
  kind: 'key', sequence: view.sequence + 1, basis: view.basis,
  key: 'x', modifiers: 0, composing: false,
});
const digest = /^[0-9a-f]{64}$/u;

function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jim-echo-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function run(dir, ...requests) {
  const result = spawnSync(host, ['--jim'], {
    cwd: dir,
    env: { ...process.env, JEDIT_ECHO_WAL_DIR: join(dir, 'realm') },
    input: requests.map(frame).join('\n') + '\n',
    encoding: 'utf8',
    timeout: 90_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
  const responses = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(responses.map(r => r.requestId), requests.map((_, i) => i + 1));
  return responses;
}

function check(view, text, register, sequence) {
  assert.equal(view.kind, 'projection', JSON.stringify(view));
  assert.equal(view.mode, 'normal');
  assert.equal(view.cursor, 0);
  assert.equal(view.pending, '');
  assert.equal(view.register, register);
  assert.equal(view.text, text);
  assert.equal(view.sequence, sequence);
  assert.match(view.basis, digest);
  if (sequence === 0) return;
  for (const field of ['attempt', 'release', 'reading', 'receipt', 'observation']) {
    assert.match(view.evidence[field], digest, field);
  }
  assert.ok(view.evidence.order >= sequence);
}

test('Jim commits a key once and recovers the same editor, reading and terminal evidence', t => {
  const dir = workspace(t);
  const [initial] = run(dir, open);
  check(initial, 'abc', '', 0);
  const first = key(initial);
  const [, applied, duplicate] = run(dir, open, first, first);
  check(applied, 'bc', 'a', 1);
  assert.notEqual(applied.basis, initial.basis);
  if (duplicate.kind === 'projection') {
    assert.deepEqual(duplicate, { ...applied, requestId: duplicate.requestId });
  } else {
    assert.equal(duplicate.kind, 'obstructed');
  }
  const [recovered, stale, next] = run(dir, open, { ...first, sequence: 2 }, key(applied));
  assert.deepEqual(recovered, { ...applied, requestId: 1 });
  assert.equal(stale.kind, 'obstructed');
  check(next, 'c', 'b', 2);
  assert.equal(next.evidence.release, applied.evidence.release);
  for (const field of ['attempt', 'reading', 'receipt', 'observation', 'order']) {
    assert.notEqual(next.evidence[field], applied.evidence[field], field);
  }
  const [changed] = run(dir, { ...open, initialText: 'xyz' });
  assert.equal(changed.kind, 'obstructed');
  assert.deepEqual(run(dir, open)[0], { ...next, requestId: 1 });
});

test('the Jim process refuses caller commands, patches, packages and fallback without changing state', t => {
  const dir = workspace(t);
  const [initial] = run(dir, open);
  check(initial, 'abc', '', 0);
  const valid = key(initial);
  const attempts = [
    { ...valid, kind: 'replace', startByte: 0, endByte: 1, insertText: '' },
    { ...valid, patch: [] }, { ...valid, package: '00' }, { ...valid, fallback: true },
    { ...valid, key: 'q' }, { ...valid, composing: true }, { ...valid, modifiers: 1 },
    { ...valid, sequence: 2 }, { ...valid, basis: '0'.repeat(64) },
  ];
  const [, ...answers] = run(dir, open, ...attempts);
  for (const answer of answers) {
    assert.equal(answer.kind, 'obstructed', JSON.stringify(answer));
    assert.match(answer.code, /^[a-z-]+$/u);
  }
  assert.deepEqual(run(dir, open)[0], initial);
});

test('a slow replay cannot lose its host to a fixed response deadline', async t => {
  const { jimHost } = await import('../dist/adapters/jim-host-process.js');
  const { openRequest } = await import('../dist/adapters/jim-wire.js');
  const cwd = process.cwd();
  const dir = workspace(t);
  process.chdir(dir);
  try {
    const session = jimHost(join(dir, 'one'));
    try {
      t.mock.timers.enable({ apis: ['setTimeout'] });
      const result = session.exchange(openRequest('abc'));
      t.mock.timers.tick(31_000);
      t.mock.timers.reset();
      check(await result, 'abc', '', 0);
    } finally {
      session.close();
    }
  } finally {
    process.chdir(cwd);
  }
});

function assertEdit(view, end) {
  const { priorHead, head, start, priorEnd, resultEnd } = view.evidence.edit;
  assert.match(priorHead, digest);
  assert.match(head, digest);
  assert.notEqual(priorHead, head);
  assert.deepEqual([start, priorEnd, resultEnd], [0, 1, end]);
}

test('tilde replaces only the first of two resulting equal substrings and replays the receipt', t => {
  const dir = workspace(t);
  const source = { ...open, initialText: 'aéAé' };
  const [initial] = run(dir, source);
  const toggle = { ...key(initial), key: '~' };
  const [, applied, duplicate] = run(dir, source, toggle, toggle);
  check(applied, 'AéAé', 'a', 1);
  assertEdit(applied, 1);
  assert.deepEqual(duplicate, { ...applied, requestId: 3 });
  const [recovered, stale] = run(dir, source, { ...toggle, sequence: 2 });
  assert.deepEqual(recovered, { ...applied, requestId: 1 });
  assert.equal(stale.code, 'stale-basis');
  const [unchanged, next] = run(dir, source, { ...key(applied), key: '`', modifiers: 1 });
  assert.deepEqual(unchanged, recovered);
  check(next, source.initialText, 'A', 2);
  assertEdit(next, 1);
  assert.equal(next.evidence.edit.priorHead, applied.evidence.edit.head);
  assert.notEqual(next.evidence.receipt, applied.evidence.receipt);
  assert.deepEqual(run(dir, source)[0], { ...next, requestId: 1 });
});

test('a tilde cannot overwrite a partial UTF-8 character or change prior committed evidence', t => {
  const dir = workspace(t);
  const source = { ...open, initialText: 'aé' };
  const [initial] = run(dir, source);
  const [, applied] = run(dir, source, key(initial));
  check(applied, 'é', 'a', 1);
  assertEdit(applied, 0);
  const [, refused] = run(dir, source, { ...key(applied), key: '~' });
  assert.equal(refused.kind, 'obstructed');
  assert.deepEqual(run(dir, source)[0], { ...applied, requestId: 1 });
});

test('range evidence distinguishes identical bytes after a cold restart and exposes gaps', t => {
  const dir = workspace(t);
  const seed = { ...open, initialText: 'aAé' };
  const [initial] = run(dir, seed);
  const ask = ({ basis }, start, end) => ({ kind: 'explainRange', basis, start, end });
  const [, imported, first] = run(dir, seed, ask(initial, 0, 4), { ...key(initial), key: '~' });
  assert.equal(imported.kind, 'range', JSON.stringify(imported));
  assert.match(imported.bufferId, digest);
  assert.equal(imported.head, first.evidence.edit.priorHead);
  assert.equal(first.text, 'AAé');
  const query = ask(first, 0, 4);
  const [, both, left, right, stale, split, empty, past, second] = run(dir, seed,
    query, ask(first, 0, 1), ask(first, 1, 4), ask(initial, 0, 1), ask(first, 2, 3),
    ask(first, 1, 1), ask(first, 0, 5), { ...key(first), key: '~' });
  assert.deepEqual(both, {
    proof: { posture: 'none' },
    ...query, requestId: 2, kind: 'range', coverage: 'complete', head: first.evidence.edit.head,
    bufferId: imported.bufferId, fragments: [
      { kind: 'edit', start: 0, end: 1, evidence: first.evidence },
      { kind: 'import', start: 1, end: 4, sourceHead: imported.head, sourceStart: 1, sourceEnd: 4 },
    ],
  });
  assert.deepEqual([...left.fragments, ...right.fragments], both.fragments);
  assert.equal(stale.code, 'stale-basis');
  for (const reply of [split, empty, past]) assert.equal(reply.code, 'invalid-range');
  const [, partial, missing] = run(dir, seed, ask(second, 0, 4), ask(second, 1, 4));
  assert.equal(partial.coverage, 'partial');
  assert.equal(partial.fragments[0].evidence.receipt, second.evidence.receipt);
  assert.equal(missing.coverage, 'unavailable');
  assert.deepEqual(missing.fragments, [{ kind: 'unavailable', start: 1, end: 4, reason: 'history-unavailable' }]);
  assert.deepEqual(partial.fragments.slice(1), missing.fragments);
});

test('deletion translates surviving import offsets without a synthetic insertion', t => {
  const dir = workspace(t);
  const [initial] = run(dir, open);
  const [, applied] = run(dir, open, key(initial));
  const [, span] = run(dir, open, { kind: 'explainRange', basis: applied.basis, start: 0, end: 2 });
  assert.deepEqual(span.fragments, [{ kind: 'import', start: 0, end: 2,
    sourceHead: applied.evidence.edit.priorHead, sourceStart: 1, sourceEnd: 3 }]);
});

test('editing one of two equal imported letters leaves the other at its original offset', t => {
  const dir = workspace(t);
  const seed = { ...open, initialText: 'aa' };
  const [initial] = run(dir, seed);
  const [, first] = run(dir, seed, { ...key(initial), key: '~' });
  assert.equal(first.text, 'Aa');
  const span = { kind: 'explainRange', basis: first.basis, start: 0, end: 1 };
  const [, edited, original, reversed, forged, recovered] = run(dir, seed,
    span, { ...span, start: 1, end: 2 }, { ...span, start: 2 }, { ...span, head: first.evidence.edit.priorHead }, span);
  assert.deepEqual(edited.fragments, [{ kind: 'edit', start: 0, end: 1, evidence: first.evidence }]);
  assert.deepEqual(original.fragments, [{ kind: 'import', start: 1, end: 2,
    sourceHead: first.evidence.edit.priorHead, sourceStart: 1, sourceEnd: 2 }]);
  assert.equal(reversed.code, 'invalid-range');
  assert.equal(forged.code, 'invalid-protocol-request');
  assert.deepEqual(recovered, { ...edited, requestId: recovered.requestId });
});

test('dot re-resolves a deletion after restart and retains the original terminal identity', t => {
  const dir = workspace(t);
  const dot = view => ({ ...key(view), key: '.' });
  const [initial] = run(dir, open);
  const [, absent, source] = run(dir, open, dot(initial), key(initial));
  assert.equal(absent.code, 'key-obstructed');
  check(source, 'bc', 'a', 1);
  const [, rejected, repeated, duplicate] = run(dir, open, { ...dot(source), modifiers: 1 }, dot(source), dot(source));
  assert.equal(rejected.code, 'key-obstructed');
  check(repeated, 'c', 'b', 2);
  const origin = { attempt: source.evidence.attempt, receipt: source.evidence.receipt, head: source.evidence.edit.priorHead };
  assert.deepEqual(repeated.evidence.repeat, origin);
  assert.equal(repeated.evidence.edit.priorHead, source.evidence.edit.head);
  assert.notEqual(repeated.evidence.receipt, origin.receipt);
  assert.deepEqual(duplicate, { ...repeated, requestId: duplicate.requestId });
  const [, stale, last] = run(dir, open, dot(initial), dot(repeated));
  assert.equal(stale.code, 'stale-basis');
  check(last, '', 'c', 3);
  assert.deepEqual(last.evidence.repeat, origin);
  const [, refused] = run(dir, open, dot(last));
  assert.equal(refused.code, 'key-obstructed');
  assert.deepEqual(run(dir, open)[0], { ...last, requestId: 1 });
});

test('dot recomputes case and a later deletion replaces its intent without splitting UTF-8', t => {
  const dir = workspace(t);
  const seed = { ...open, initialText: 'aé' };
  const [initial] = run(dir, seed);
  const [, first] = run(dir, seed, { ...key(initial), key: String.fromCharCode(96), modifiers: 1 });
  check(first, 'Aé', 'a', 1);
  const [, invalid, again] = run(dir, seed, { ...key(first), key: '?' }, { ...key(first), key: '.' });
  assert.equal(invalid.code, 'key-obstructed');
  check(again, 'aé', 'A', 2);
  assert.equal(again.evidence.repeat.receipt, first.evidence.receipt);
  const [, erased] = run(dir, seed, key(again));
  check(erased, 'é', 'a', 3);
  assert.equal(erased.evidence.repeat, undefined);
  const [, refused] = run(dir, seed, { ...key(erased), key: '.' });
  assert.equal(refused.code, 'key-obstructed');
  assert.deepEqual(run(dir, seed)[0], { ...erased, requestId: 1 });
});

test('recorded Jim script stops on a fresh non-letter and keeps its prefix across processes', t => {
  const dir = workspace(t);
  const seed = { ...open, initialText: 'ab1' };
  const [initial] = run(dir, seed);
  const record = (view, glyph) => ({ ...key(view), key: glyph, modifiers: 4 });
  const [, first] = run(dir, seed, record(initial, 'd'));
  check(first, 'b1', 'a', 1);
  const [, second] = run(dir, seed, record(first, 't'));
  check(second, 'B1', 'b', 2);
  const play = { ...key(second), key: '@' };
  const [, stopped] = run(dir, seed, play);
  check(stopped, '1', 'B', 3);
  const report = stopped.script;
  assert.deepEqual(report.recorded, [first.evidence.receipt, second.evidence.receipt]);
  assert.equal(report.macroId, first.evidence.attempt);
  assert.equal(report.applied, 1);
  assert.equal(report.transitions[0].receipt, stopped.evidence.receipt);
  assert.equal(report.transitions[0].priorHead, second.evidence.edit.head);
  assert.equal(report.reading, stopped.evidence.edit.head);
  assert.equal(report.obstructed.entry, 2);
  assert.equal(report.obstructed.reason, "not-ascii-letter");
  assert.equal(report.posture, "obstructed");
  assert.equal(report.obstructed.head, report.reading);
  assert.match(report.obstructed.receipt, digest);
  const [reopened, duplicate] = run(dir, seed, play);
  assert.deepEqual(reopened, { ...stopped, requestId: 1 });
  assert.deepEqual(duplicate, stopped);
});

test('replay stops before a non-ASCII toggle and reopens the committed erase', t => {
  const dir = workspace(t);
  const seed = { ...open, initialText: 'abé' };
  const [initial] = run(dir, seed);
  const [, first] = run(dir, seed, { ...key(initial), key: 'd', modifiers: 4 });
  const [, second] = run(dir, seed, { ...key(first), key: 't', modifiers: 4 });
  check(second, 'Bé', 'b', 2);
  const [, stopped] = run(dir, seed, { ...key(second), key: '@' });
  check(stopped, 'é', 'B', 3);
  assert.equal(stopped.script.applied, 1);
  assert.equal(stopped.script.obstructed.entry, 2);
  assert.equal(stopped.script.obstructed.reason, 'no-ascii-byte');
  assert.deepEqual(run(dir, seed), [{ ...stopped, requestId: 1 }]);
});
