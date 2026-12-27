import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

const script = 'scripts/jedit-buffer-mode-witness.mts';
const opening = {
  kind: 'projection', requestId: 1, text: 'secret', cursor: 0, register: 'private',
  pending: '', mode: 'normal', basis: 'a'.repeat(64), sequence: 0, evidence: null,
};
const obstruction = { kind: 'obstructed', requestId: 1, code: 'blocked', message: 'private' };
const evidence = {
  order: 1, attempt: '1'.repeat(64), release: '2'.repeat(64), reading: '3'.repeat(64),
  observation: '4'.repeat(64), receipt: '5'.repeat(64),
  edit: { priorHead: '6'.repeat(64), head: '7'.repeat(64), start: 0, priorEnd: 1, resultEnd: 0 },
};
const edit = { ...opening, requestId: 2, sequence: 1, evidence, basis: 'b'.repeat(64), text: 'ecret' };

function run(...frames) {
  const input = frames.map(frame => JSON.stringify(frame)).join('\n');
  return spawnSync(process.execPath, [script, '--json', 'notes'], { input, encoding: 'utf8' });
}

function report(...frames) {
  const result = run(...frames);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(result.stdout, /secret|private|ecret/u);
  return JSON.parse(result.stdout);
}

test('opening distinguishes unavailable file posture from clean or exported', () => {
  assert.deepEqual(report(opening).buffer, {
    id: 'notes', basis: opening.basis, sequence: 0, dirty: null, exportTarget: null,
    modePack: null, retainedRefs: null, obstruction: null,
  });
});

test('normal adds edit commands alongside terminal quit and explains startup exclusions', () => {
  const mode = report(opening).mode;
  const enabled = ['erase', 'move-right', 'quit', 'record-erase', 'record-repeat', 'record-toggle', 'repeat', 'replay', 'toggle-case'];
  assert.equal(mode.name, 'normal');
  assert.deepEqual(mode.enabled.map(command => command.id), enabled);
  assert.deepEqual(mode.delta, {
    from: 'startup', added: enabled, removed: ['help', 'open', 'version'],
  });
  assert.deepEqual(mode.unsupported, mode.delta.removed.map(id => ({ id, reason: 'startup only' })));
  assert.deepEqual(mode.providers, { syntax: null, structural: null });
  assert.deepEqual(mode.features, { added: enabled.filter(id => id !== 'quit'), upgraded: [] });
});

test('an obstruction preserves the last successful basis and receipt', () => {
  const { buffer } = report(opening, edit, { ...obstruction, requestId: 3 });
  assert.equal(buffer.basis, edit.basis);
  assert.equal(buffer.retainedRefs.receipt, evidence.receipt);
  assert.equal(buffer.obstruction, 'blocked');
});

test('failed open cannot imply normal mode', () => {
  const result = report(obstruction);
  assert.equal(result.mode, null);
  assert.equal(result.buffer.basis, null);
  assert.equal(result.buffer.obstruction, 'blocked');
});

test('a new request ID cannot turn an exact key retry into a second edit', () => {
  const retry = { ...edit, requestId: 3 };
  const result = run(opening, edit, retry);
  assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', 'Invalid Jim report input\n']);
});

test('invalid streams fail closed without partial reports or raw input', () => {
  for (const frames of [[], [opening, opening], [{ ...opening, mode: 'private' }]]) {
    const result = run(...frames);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, 'Invalid Jim report input\n');
  }
});

test('an invalid text byte cannot turn into a successful report with replacement text', () => {
  const input = Buffer.from(JSON.stringify(opening));
  input[input.indexOf('secret')] = 0xff;
  const result = spawnSync(process.execPath, [script, '--json', 'notes'], { input, encoding: 'utf8' });
  assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', 'Invalid Jim report input\n']);
});

test('the report stream preserves each UTF-8 scalar split across chunks', async () => {
  const { reportLines } = await import('../scripts/jim-report-lines.mts');
  const line = JSON.stringify({ ...opening, text: 'é文😀' });
  const bytes = Buffer.from(line + '\r\n');
  const chunks = Array.from(bytes, byte => Buffer.of(byte));
  assert.deepEqual(await Array.fromAsync(reportLines(chunks)), [line]);
});

test('a truncated final scalar invalidates the entire report even after a good reply', () => {
  const input = Buffer.concat([Buffer.from(JSON.stringify(opening) + '\n'), Buffer.of(0xf0, 0x9f)]);
  const result = spawnSync(process.execPath, [script, '--json', 'notes'], { input, encoding: 'utf8' });
  assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', 'Invalid Jim report input\n']);
});

test('recorded explanations cannot contradict the reading or relax host validation', () => {
  const why = {
    basis: opening.basis, intent: null, sourceReceipt: null, outcome: 'blocked', target: null, reason: 'missing-source',
  };
  const blocked = { ...obstruction, requestId: 2, code: 'key-obstructed', why };
  for (const frames of [
    [{ ...opening, why }], [opening, { ...edit, why }], [opening, { ...blocked, why: null }],
    [opening, { ...blocked, why: { ...why, basis: edit.basis } }],
    [opening, { ...blocked, why: { ...why, reason: 'empty-buffer' } }],
    [opening, { ...blocked, why: { ...why, injected: true } }],
    [opening, { ...blocked, injected: true }],
  ]) {
    const result = run(...frames);
    assert.deepEqual([result.status, result.stdout, result.stderr], [2, '', 'Invalid Jim report input\n']);
  }
});
