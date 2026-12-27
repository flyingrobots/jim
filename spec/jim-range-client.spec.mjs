import assert from 'node:assert/strict';
import { channel } from 'node:diagnostics_channel';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';
import { TEST_SHARDS, testShardForSpec } from '../scripts/ci/test-shards.mjs';

test('the range witness runs on the shard that installs the host', () => {
  assert.equal(testShardForSpec('spec/jim-range-client.spec.mjs'), TEST_SHARDS.EchoAuthority);
});

const { jimHost } = await importDist('adapters', 'jim-host-process.js');
const { keyRequest, openRequest, rangeRequest, decodeRangeReply } = await importDist('adapters', 'jim-wire.js');

const digest = char => char.repeat(64);
const edit = { priorHead: digest('1'), head: digest('2'), start: 0, priorEnd: 1, resultEnd: 1 };
const evidence = {
  attempt: digest('3'), release: digest('4'), reading: digest('5'),
  observation: digest('6'), receipt: digest('7'), order: 1, edit,
};
const view = {
  requestId: 2, kind: 'projection', text: 'AéAé', sequence: 1, basis: digest('8'),
  mode: 'normal', cursor: 0, register: 'a', pending: '', evidence,
};
const first = { kind: 'edit', start: 0, end: 1, evidence };
const rest = { kind: 'import', start: 1, end: 6, sourceStart: 1, sourceEnd: 6, sourceHead: edit.priorHead };
const gap = { kind: 'unavailable', start: 1, end: 6, reason: 'history-unavailable' };
const answer = {
  proof: { posture: 'none' },
  requestId: 3, kind: 'range', bufferId: digest('9'), basis: view.basis,
  head: edit.head, start: 0, end: 6, coverage: 'complete', fragments: [first, rest],
};
function decode(value, start = 0, end = 6) {
  return decodeRangeReply(JSON.stringify(value), rangeRequest(view, start, end, 3), view);
}

test('range transport sends only the observed basis and byte bounds, and keeps gaps explicit', () => {
  assert.deepEqual(rangeRequest(view, 0, 6, 3), { requestId: 3, kind: 'explainRange', basis: view.basis, start: 0, end: 6 });
  for (const report of [
    answer,
    { ...answer, coverage: 'partial', fragments: [first, gap] },
    { ...answer, coverage: 'unavailable', fragments: [{ ...gap, start: 0 }] },
    { requestId: 3, kind: 'obstructed', code: 'invalid-protocol-request', message: 'unsupported' },
  ]) assert.deepEqual(decode(report), report);
});

test('mismatched identities, unsupported evidence and incomplete or invalid spans fail closed', () => {
  assert.deepEqual(decode(answer), answer);
  for (const change of [
    { requestId: 2 }, { basis: digest('c') }, { head: digest('b') }, { bufferId: '9' },
    { start: 1 }, { end: 5 }, { coverage: 'partial' }, { coverage: 'unavailable' }, { fragments: [] },
    { fragments: [first, gap] }, { fragments: [rest] }, { fragments: [rest, first] }, { fragments: [first, first, rest] },
    { fragments: [first, { ...rest, sourceEnd: 7 }] }, { fragments: [first, { ...rest, sourceHead: edit.head }] },
    { fragments: [{ ...first, evidence: { ...evidence, receipt: digest('0') } }, rest] },
    { fragments: [{ ...rest, sourceStart: 0, start: 0 }] }, { fragments: [first, { ...rest, optimistic: true }] },
    { fragments: [first, { ...rest, end: 2, sourceEnd: 2 }, { ...rest, start: 2, sourceStart: 2 }] },
  ]) assert.throws(() => decode({ ...answer, ...change }), /range/iu, JSON.stringify(change));
  for (const end of [0, 2, 7]) assert.throws(() => decode({ ...answer, end }, 0, end), /range/iu);
  assert.throws(() => decode({ requestId: 4, kind: 'obstructed', code: 'stale-basis', message: 'wrong request' }), /range/iu);
});

test('only one retained transition can connect an imported suffix to its original bytes', () => {
  const prior = { ...view, evidence: null, sequence: 0 };
  const removed = { ...view, evidence: { ...evidence, edit: { ...edit, resultEnd: 0 } } };
  const imported = { ...rest, start: 0, sourceStart: 0, sourceHead: answer.head };
  const shifted = { ...imported, sourceHead: edit.priorHead, sourceStart: 1, sourceEnd: 7 };
  const decodeFor = (projection, fragment) => decodeRangeReply(
    JSON.stringify({ ...answer, fragments: [fragment] }), rangeRequest(projection, 0, 6, 3), projection,
  );
  assert.deepEqual(decodeFor(prior, imported).fragments, [imported]);
  assert.throws(() => decodeFor(prior, shifted), /range/iu);
  assert.deepEqual(decodeFor(removed, shifted).fragments, [shifted]);
  assert.throws(() => decodeFor(removed, { ...imported, sourceHead: edit.priorHead }), /range/iu);
  assert.throws(() => decodeFor({ ...removed, sequence: 2 }, shifted), /range/iu);
});

async function session(dir, inspect) {
  const host = jimHost(join(dir, 'one'));
  try {
    assert.equal(typeof host.explainRange, 'function');
    const initial = await host.exchange(openRequest('aéAé'));
    assert.equal(initial.kind, 'projection');
    return await inspect(host, initial);
  } finally {
    await host.close();
  }
}

async function editOnce(host, initial) {
  const key = { key: '~', modifiers: 0, composing: false };
  const applied = await host.exchange(keyRequest(initial, key), initial);
  assert.equal(applied.text, 'AéAé');
  const [changed, untouched, stale, split, past] = await Promise.all([
    host.explainRange(applied, 0, 3), host.explainRange(applied, 3, 6),
    host.explainRange(initial, 0, 3), host.explainRange(applied, 0, 2), host.explainRange(applied, 0, 7),
  ]);
  assert.deepEqual([changed, untouched, stale, split, past].map(reply => reply.requestId), [3, 4, 5, 6, 7]);
  assert.deepEqual([stale.code, split.code, past.code], ['stale-basis', 'invalid-range', 'invalid-range']);
  assert.deepEqual(changed.proof, { posture: 'none' });
  assert.deepEqual(changed.fragments, [
    { kind: 'edit', start: 0, end: 1, evidence: applied.evidence },
    { kind: 'import', start: 1, end: 3, sourceHead: applied.evidence.edit.priorHead, sourceStart: 1, sourceEnd: 3 },
  ]);
  assert.deepEqual(untouched.fragments, [{
    kind: 'import', start: 3, end: 6, sourceHead: applied.evidence.edit.priorHead, sourceStart: 3, sourceEnd: 6,
  }]);
  assert.equal(changed.bufferId, untouched.bufferId);
  assert.equal(changed.head, applied.evidence.edit.head);
  assert.equal(changed.basis, applied.basis);
  assert.equal(changed.coverage, 'complete');
  assert.equal(untouched.coverage, 'complete');
  return [changed, untouched];
}

test('the real session explains equal spans after restart and keeps queries and keys correlated', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'jim-range-'));
  const cwd = process.cwd();
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { force: true, recursive: true });
  });
  const before = await session(dir, editOnce);
  await session(dir, async (host, reopened) => {
    const next = { key: '~', modifiers: 0, composing: false };
    const [left, right, applied] = await Promise.all([
      host.explainRange(reopened, 0, 3), host.explainRange(reopened, 3, 6),
      host.exchange(keyRequest(reopened, next), reopened),
    ]);
    assert.deepEqual([left, right], before.map((result, i) => ({ ...result, requestId: i + 2 })));
    assert.equal(applied.requestId, 4);
    assert.equal(applied.text, 'aéAé');
    const mixed = await host.explainRange(applied, 0, 3);
    const missing = await host.explainRange(applied, 3, 6);
    assert.equal(mixed.coverage, 'partial');
    assert.deepEqual(mixed.fragments, [
      { kind: 'edit', start: 0, end: 1, evidence: applied.evidence }, { ...gap, end: 3 },
    ]);
    assert.equal(missing.coverage, 'unavailable');
    assert.deepEqual(missing.fragments, [{ ...gap, start: 3 }]);
  });
});

test('range proof labels preserve reported posture independently of coverage', () => {
  for (const posture of ['descriptor-only', 'verified', 'unverified']) {
    for (const system of ['Verkle/IPA', 'ZK', 'DID', 'UCAN']) {
      const proof = { posture, system };
      assert.deepEqual(decode({ ...answer, proof }).proof, proof);
    }
  }
});

test('a range requires an explicit consistent proof slot', () => {
  for (const proof of [
    undefined, null, { posture: 'none', system: 'DID' }, { posture: 'verified' },
    { posture: 'unverified' }, { posture: 'descriptor-only' },
    { posture: 'verified', system: 'other' }, { posture: 'pending', system: 'ZK' },
  ]) assert.throws(() => decode({ ...answer, proof }), TypeError);
});

test('live structure expires across edits even when parsing completes late', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'jim-structure-'));
  const cwd = process.cwd();
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { force: true, recursive: true });
  });
  await session(dir, async (host, initial) => {
    const parser = Promise.withResolvers();
    const started = Promise.withResolvers();
    const pending = host.projectStructure(reading => {
      started.resolve(reading);
      return parser.promise;
    });
    const input = await started.promise;
    assert.deepEqual(input, { text: 'aéAé', basis: initial.basis, sequence: 0, requestId: 1 });
    assert.ok(Object.isFrozen(input));
    const key = { key: '~', modifiers: 0, composing: false };
    const edited = await host.exchange(keyRequest(initial, key), initial);
    assert.equal(edited.text, 'AéAé');
    const fresh = await host.projectStructure(async reading => reading.text.indexOf('A'));
    parser.resolve(2);
    assert.equal((await pending).current(), undefined);
    assert.deepEqual(fresh.current(), {
      reading: { text: 'AéAé', basis: edited.basis, sequence: 1, requestId: 2 }, value: 0,
    });
    const restored = await host.exchange(keyRequest(edited, key), edited);
    assert.equal(restored.text, initial.text);
    assert.equal(fresh.current(), undefined);
    assert.equal((await pending).current(), undefined);
    const afterRestore = await host.projectStructure(async reading => reading.text.length);
    assert.equal(afterRestore.current().value, initial.text.length);
    await host.close();
    assert.equal(afterRestore.current(), undefined);
  });
});

test('an idle host exit retires completed, pending and future structural readings', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'jim-idle-'));
  const cwd = process.cwd();
  process.chdir(dir);
  t.after(() => {
    process.chdir(cwd);
    rmSync(dir, { force: true, recursive: true });
  });
  const children = channel('child_process');
  const spawned = [];
  const record = event => spawned.push(event.process);
  children.subscribe(record);
  const run = session(dir, async host => {
    assert.equal(spawned.length, 1);
    const [child] = spawned;
    const completed = await host.projectStructure(async reading => reading.text);
    assert.equal(completed.current().value, 'aéAé');
    const parser = Promise.withResolvers();
    const started = Promise.withResolvers();
    const pending = host.projectStructure(() => {
      started.resolve();
      return parser.promise;
    });
    await started.promise;
    const exited = once(child, 'exit');
    child.kill();
    await exited;
    parser.resolve('late');
    const late = await pending;
    const inputs = [];
    await host.projectStructure(async reading => inputs.push(reading.text));
    assert.deepEqual({ completed: completed.current(), late: late.current(), inputs }, {
      completed: undefined, late: undefined, inputs: [],
    });
  });
  children.unsubscribe(record);
  await run;
});

test('disjoint receipt binds both edits and excludes the imported gap', async () => {
  const { decodeReply, explainDot } = await importDist('adapters', 'jim-wire.js');
  const second = { start: 3, end: 4 };
  const pair = { ...evidence, edit: { ...edit, second } };
  const projection = { ...view, evidence: pair, register: '' };
  const previous = { ...view, requestId: 1, basis: digest('a'), sequence: 0, text: 'aéaé', evidence: null };
  const read = value => decodeReply(JSON.stringify(value), previous);
  assert.deepEqual(read(projection), projection);
  const blocked = explainDot(read(projection), { kind: 'obstructed', code: 'key-obstructed', message: 'Blocked', requestId: 3 });
  assert.equal(blocked.intent, null);
  assert.equal(blocked.sourceReceipt, null);
  for (const bad of [{ start: 0 }, { start: 2 }, { end: 7 }, { end: 3 }, { priorHead: digest('a') }]) {
    const invalid = { ...edit, second: { ...second, ...bad } };
    assert.throws(() => read({ ...projection, evidence: { ...pair, edit: invalid } }));
  }
  assert.throws(() => read({ ...projection, text: 'AêAé' }));
  const changed = { ...first, evidence: pair };
  const middle = { ...rest, end: 3, sourceEnd: 3 };
  const tail = { ...rest, start: 4, sourceStart: 4 };
  const fragments = [changed, middle, { ...changed, ...second }, tail];
  const explain = parts => decodeRangeReply(JSON.stringify({ ...answer, fragments: parts }),
    rangeRequest(projection, 0, 6, 3), projection);
  assert.deepEqual(explain(fragments).fragments, fragments);
  assert.throws(() => explain([changed, rest]));
  assert.throws(() => explain([{ ...changed, end: 4 }, tail]));
});
