import { isolatedCli } from './jim-install.mjs';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

const { normalizeKey, renderReply, readImport } = await importDist('adapters', 'jim-terminal.js');
const { decodeReply, keyRequest, openRequest } = await importDist('adapters', 'jim-wire.js');

const basis = 'a'.repeat(64);
const open = {
  requestId: 1, kind: 'projection', text: 'xyz', cursor: 0, register: '', pending: '',
  mode: 'normal', sequence: 0, basis, evidence: null,
};
const evidence = {
  edit: { priorHead: basis, head: 'c'.repeat(64), start: 0, priorEnd: 1, resultEnd: 1 },
  attempt: basis, release: basis, reading: basis, observation: basis, receipt: basis, order: 2,
};
const settled = { ...open, requestId: 2, sequence: 1, basis: 'b'.repeat(64), evidence };
const refused = { requestId: 2, kind: 'obstructed', code: 'bad-key', message: 'Unsupported key' };

for (const [input, key, modifiers] of [['x', 'x', 0], ['~', '~', 0], ['Y', 'y', 1], ['\x18', 'x', 4], ['🎲', '🎲', 0]]) {
  test(`raw ${JSON.stringify(input)} yields a physical event at the returned basis`, () => {
    assert.deepEqual(keyRequest(settled, normalizeKey(Buffer.from(input))), {
      requestId: 3, sequence: 2, basis: settled.basis, kind: 'key', key, modifiers, composing: false,
    });
  });
}

for (const payload of ['xx', '\x1b', '\x1b[200~xx\x1b[201~', '\x1bx', '\x00', Buffer.from([0xff])]) {
  test(`unsafe or ambiguous input ${JSON.stringify(payload)} cannot issue a key`, () => {
    assert.throws(() => normalizeKey(Buffer.from(payload)), /input/u);
  });
}

test('Ctrl-C ends delivery', () => {
  assert.equal(normalizeKey(Buffer.from('\x03')), null);
});

for (const reply of [settled, refused]) {
  test(`the host ${reply.kind} round trips including evidence and control escapes`, () => {
    const wire = renderReply(reply);
    assert.deepEqual(decodeReply(wire, open), reply);
    assert.deepEqual(JSON.parse(wire), reply);
  });
}

for (const [reason, change] of Object.entries({
  missingEdit: { evidence: { ...evidence, edit: undefined } },
  invalidSpan: { evidence: { ...evidence, edit: { ...evidence.edit, resultEnd: 2 } } },
  sameHead: { evidence: { ...evidence, edit: { ...evidence.edit, head: basis } } },
  replay: { basis }, mismatch: { requestId: 5 }, gap: { sequence: 3 },
  patch: { patch: 'x' }, forged: { evidence: { ...evidence, operation: {} } },
  omitted: { evidence: null }, digest: { evidence: { ...evidence, receipt: 'A'.repeat(64) } },
  oversized: { text: 'π'.repeat(2049) }, surrogate: { text: '\ud800' },
})) {
  test(`reject invalid host response before rendering — ${reason}`, () => {
    assert.throws(() => decodeReply(JSON.stringify({ ...settled, ...change }), open), /reply/u);
  });
}

test('recovery accepts committed evidence on the initial response', () => {
  const recovered = { ...settled, requestId: 1 };
  assert.deepEqual(decodeReply(JSON.stringify(recovered)), recovered);
});

test('terminal clips display only and strips injected controls', () => {
  const hostile = { ...open, text: 'xyz\x1b]52;secret\x07\n\x9b' };
  assert.equal(renderReply(hostile, 2), 'xy\nno\n');
  assert.doesNotMatch(renderReply(hostile, 80), /[\x1b\x07\x9b]/u);
  assert.deepEqual(JSON.parse(renderReply(hostile)), hostile);
});

test('obstruction text is inert even when the host emits controls', () => {
  const hostile = { ...refused, message: '\x1b[2J\x9b' };
  assert.match(renderReply(hostile, 80), /bad-key/u);
  assert.doesNotMatch(renderReply(hostile, 80), /[\x1b\x9b]/u);
});

test('file imports preserve a leading UTF-8 BOM', () => {
  assert.equal(readImport(Buffer.from('\ufeffx')), '\ufeffx');
});

for (const [reason, args, code] of [
  ['multiple files', ['one', 'two'], 'jim-usage'],
  ['missing file', ['dist/main.js/unavailable'], 'jim-import'],
  ['host cannot start', ['src/main.ts'], 'jim-host'],
]) {
  test(`CLI obstructs ${reason} without launching a workspace`, t => {
    const result = spawnSync(process.execPath, [isolatedCli(t), ...args], {
      encoding: 'utf8', timeout: 3000, env: { JEDIT_ECHO_HOST_BIN: process.execPath },
    });
    assert.equal(result.status, 1, String(result.error ?? result.stderr));
    assert.equal(result.stderr, '');
    assert.equal(JSON.parse(result.stdout).code, code);
  });
}

test('piped JSON preserves astral format controls without emitting them literally', () => {
  const reply = { ...open, text: 'a\u{e0001}b' };
  const wire = renderReply(reply);
  assert.deepEqual(JSON.parse(wire), reply);
  assert.doesNotMatch(wire, /\p{Cf}/u);
});

for (const [id, request] of [[1, openRequest('abc')], [2, keyRequest(open, normalizeKey(Buffer.from('x')))]]) {
  test(`frame ${id} starts with the host's required requestId prefix`, () => {
    assert.equal(JSON.stringify(request).split(',')[0], `{"requestId":${id}`);
  });
}

test('a new receipt must continue the previous edit head', () => {
  const next = {
    ...settled, requestId: 3, sequence: 2, basis: 'd'.repeat(64),
    evidence: { ...evidence, order: 3, receipt: 'e'.repeat(64) },
  };
  assert.throws(() => decodeReply(JSON.stringify(next), settled), /Stale Jim reply/u);
  next.evidence.edit = { ...evidence.edit, priorHead: evidence.edit.head, head: 'f'.repeat(64) };
  assert.deepEqual(decodeReply(JSON.stringify(next), settled), next);
});

test('the session rejects a foreign or self-referential repeat source', () => {
  const repeat = { attempt: evidence.attempt, receipt: evidence.receipt, head: evidence.edit.priorHead };
  const next = { ...settled, requestId: 3, basis: 'd'.repeat(64), sequence: 2, evidence: {
    ...evidence, order: 3, attempt: 'e'.repeat(64), receipt: 'f'.repeat(64), repeat,
    edit: { ...evidence.edit, priorHead: evidence.edit.head, head: 'd'.repeat(64) },
  } };
  assert.deepEqual(decodeReply(JSON.stringify(next), settled), next);
  for (const change of [{ receipt: next.evidence.receipt }, { attempt: next.evidence.attempt }, { head: next.evidence.edit.head }]) {
    const forged = { ...next, evidence: { ...next.evidence, repeat: { ...repeat, ...change } } };
    assert.throws(() => decodeReply(JSON.stringify(forged), settled), /reply/u);
  }
});

test('terminal why shows the resolved range or the obstruction within the available width', () => {
  const source = { intent: 'erase', sourceReceipt: basis, basis };
  const resolved = { ...source, outcome: 'resolved', target: { start: 0, end: 1 } };
  const blocked = { ...source, outcome: 'blocked', target: null, reason: 'empty-buffer' };
  assert.match(renderReply({ ...settled, why: resolved }, 80), /Repeat erase resolved at bytes \[0,1\)/u);
  assert.match(renderReply({ ...refused, why: blocked }, 80), /Repeat erase blocked.*empty-buffer/u);
  assert.match(renderReply({ ...refused, why: blocked }, 12), /Repeat erase\n/u);
});

test('only projected terminal frames identify graph rope authority', () => {
  for (const view of [open, settled]) {
    const [, footer] = renderReply(view, 80).split('\n');
    assert.match(footer, /^normal  graph rope  cursor 0/u);
    assert.deepEqual(JSON.parse(renderReply(view)), view);
  }
  assert.doesNotMatch(renderReply(refused, 80), /graph rope/u);
});

test('terminal explanations stay outside the strict host protocol', () => {
  for (const reply of [settled, refused]) {
    assert.throws(() => decodeReply(JSON.stringify({ ...reply, why: {} }), open), /Invalid Jim reply/u);
  }
});

test('macro projection validates both transitions and displays progress', () => {
  const head = 'd'.repeat(64);
  const middle = 'e'.repeat(64);
  const priorHead = evidence.edit.head;
  const a = { entry: 1, priorHead, head: middle, receipt: middle, attempt: middle };
  const b = { entry: 2, priorHead: middle, head, receipt: head, attempt: head };
  const recorded = [basis, priorHead];
  const script = { register: 'a1', posture: 'ready', macroId: basis, recorded, applied: 0,
    transitions: [], reading: priorHead, obstructed: null };
  const previous = { ...settled, sequence: 2, script };
  const result = { ...previous, basis: head, sequence: 4, requestId: 3,
    evidence: { ...evidence, edit: { ...evidence.edit, priorHead: middle, head }, order: 4, receipt: head, attempt: head },
    script: { ...script, posture: 'complete', applied: 2, transitions: [a, b], reading: head } };
  assert.deepEqual(decodeReply(JSON.stringify(result), previous), result);
  const stop = { entry: 1, priorHead: head, head, attempt: basis, receipt: basis, reason: 'no-ascii-byte' };
  const restart = { ...result, requestId: 4, script: { ...script, reading: head, posture: 'obstructed', obstructed: stop } };
  assert.deepEqual(decodeReply(JSON.stringify(restart), result), restart);
  assert.match(renderReply(result, 100), /Macro a1.*2 applied/u);
  const forged = { ...result, script: { ...result.script, posture: "recording" } };
  assert.throws(() => decodeReply(JSON.stringify(forged), previous));
  for (const broken of [{ ...a, head }, { ...a, receipt: head }, { ...a, priorHead: middle }]) {
    const invalid = { ...result, script: { ...result.script, transitions: [broken, b] } };
    assert.throws(() => decodeReply(JSON.stringify(invalid), previous));
  }
});

test('only the retained first transition can recover a second-entry stop', () => {
  const previous = interruptedReplay();
  const { script } = previous;
  const { reading: head, transitions: [first] } = script;
  const stop = { entry: 2, priorHead: head, head, attempt: head, receipt: head, reason: 'not-ascii-letter' };
  const next = { ...previous, requestId: 3, script: { ...script, posture: 'obstructed', obstructed: stop } };
  assert.deepEqual(decodeReply(JSON.stringify(next), previous), next);
  const reset = { applied: 0, transitions: [], obstructed: { ...stop, entry: 1 } };
  const lost = { ...next, script: { ...next.script, ...reset } };
  assert.throws(() => decodeReply(JSON.stringify(lost), previous));
  const ready = { ...previous, script: { ...script, posture: 'ready', applied: 0, transitions: [] } };
  assert.deepEqual(decodeReply(JSON.stringify(lost), ready), lost);
  const replaced = { ...lost, requestId: 4, script: { ...lost.script, obstructed: { ...reset.obstructed, receipt: settled.basis } } };
  assert.throws(() => decodeReply(JSON.stringify(replaced), lost));
  for (const altered of [reset, { transitions: [{ ...first, receipt: head }] }, { recorded: [head, basis] },
    { obstructed: { ...stop, receipt: settled.basis } }]) {
    const forged = { ...next, requestId: 4, script: { ...next.script, ...altered } };
    assert.throws(() => decodeReply(JSON.stringify(forged), next));
  }
});

test('a new second-entry stop must belong to the selected script', () => {
  const priorHead = evidence.edit.head;
  const head = 'd'.repeat(64);
  const first = { entry: 1, priorHead, head, attempt: head, receipt: head };
  const script = { register: 'a1', posture: 'ready', macroId: basis, recorded: [basis, priorHead],
    applied: 0, transitions: [], reading: priorHead, obstructed: null };
  const previous = { ...settled, script };
  const stop = { entry: 2, priorHead: head, head, attempt: basis, receipt: basis, reason: 'not-ascii-letter' };
  const next = { ...previous, requestId: 3, basis: head, sequence: 2,
    evidence: { ...evidence, edit: { ...evidence.edit, priorHead, head }, order: 3, receipt: head, attempt: head },
    script: { ...script, posture: 'obstructed', applied: 1, transitions: [first], reading: head, obstructed: stop } };
  assert.deepEqual(decodeReply(JSON.stringify(next), previous), next);
  const switched = { ...next, script: { ...next.script, macroId: head } };
  assert.throws(() => decodeReply(JSON.stringify(switched), previous));
});

function interruptedReplay() {
  const head = evidence.edit.head;
  const first = { entry: 1, priorHead: basis, head, attempt: basis, receipt: basis };
  const script = { register: 'a1', posture: 'in-progress', macroId: basis, recorded: [basis, head],
    applied: 1, transitions: [first], reading: head, obstructed: null };
  return { ...settled, script };
}

test('40 columns show the blocked macro entry and reason', () => {
  const { script } = interruptedReplay();
  const obstructed = { entry: 2, reason: 'not-ascii-letter' };
  const output = renderReply({ ...settled, script: { ...script, posture: 'obstructed', obstructed } }, 40);
  assert.match(output, /stopped at entry 2 not-ascii-letter/u);
});

test('a refusal cannot reuse a settled attempt even with a different receipt', () => {
  const previous = interruptedReplay();
  const head = previous.script.reading;
  const obstructed = { entry: 2, priorHead: head, head, attempt: basis, receipt: head, reason: 'no-ascii-byte' };
  const script = { ...previous.script, posture: 'obstructed', obstructed };
  assert.throws(() => decodeReply(JSON.stringify({ ...previous, requestId: 3, script }), previous), TypeError);
});

test('resumed completion preserves the recording and settled transition', () => {
  const previous = interruptedReplay();
  const priorHead = previous.script.reading;
  const head = 'd'.repeat(64);
  const second = { entry: 2, priorHead, head, attempt: head, receipt: head };
  const [first] = previous.script.transitions;
  const script = { ...previous.script, posture: 'complete', applied: 2, transitions: [first, second], reading: head };
  const next = { ...previous, requestId: 3, sequence: 2, basis: head, script,
    evidence: { ...evidence, order: 3, attempt: head, receipt: head, edit: { ...evidence.edit, priorHead, head } } };
  assert.deepEqual(decodeReply(JSON.stringify(next), previous), next);
  const ordinary = { ...next };
  delete ordinary.script;
  assert.deepEqual(decodeReply(JSON.stringify(ordinary), previous), ordinary);
  for (const change of [{ macroId: head }, { recorded: [head, basis] },
    { transitions: [{ ...first, receipt: priorHead }, second] }]) {
    const forged = { ...next, script: { ...script, ...change } };
    assert.throws(() => decodeReply(JSON.stringify(forged), previous), TypeError);
  }
});

test('a motion receipt advances only the cursor and reading', () => {
  const { edit, ...motion } = evidence;
  const moved = { ...settled, cursor: 1, evidence: null, motion };
  assert.deepEqual(decodeReply(JSON.stringify(moved), open), moved);
  const replay = { ...moved, requestId: 1 };
  assert.deepEqual(decodeReply(JSON.stringify(replay)), replay);
  for (const change of [
    { motion: undefined }, { motion: { ...motion, edit } }, { evidence },
    { basis }, { text: 'abc' }, { cursor: 0 }, { register: 'x' }, { sequence: 2 },
  ]) {
    assert.throws(() => decodeReply(JSON.stringify({ ...moved, ...change }), open));
  }
});
