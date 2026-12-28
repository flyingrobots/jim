import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

const newest = 'newest-first';
const id = (digit) => digit.repeat(64);
const scope = { bufferId: id('1'), basisHeadId: id('2'), worldlineId: id('3'), historyBinding: id('4'), direction: newest };
const request = { ...scope, limit: 2 };
const replace = 3329158538;
const page = {
  kind: 'history-page', requestId: 1, ...scope, frontier: '8', calls: 1, rows: [], coverage: 'complete', next: null,
  binding: 'unverified', ranges: 'unknown', gaps: 'unknown', supported: 'retained-edits', inverse: 'unsupported',
  undo: 'unknown', redo: 'unknown',
};

// Independent encoding of Echo's CausalTickReceiptRef: ticks are little-endian, hashes are raw bytes.
function row(submission, tick = 8n, decision = 'applied') {
  const ticks = Buffer.alloc(16);
  ticks.writeBigUInt64LE(tick);
  ticks.writeBigUInt64LE(37n, 8);
  const receipt = scope.worldlineId + ticks.toString('hex') + id('5') + id(submission) + id('7') + id('8');
  return { receipt, operation: replace, decision };
}

test('history round-trips a retained Jim edit without changing the text, head or receipt log', async (t) => {
  const { createEchoTextContractHostProcess } = await importDist('adapters', 'echo-text-contract-host-process.js');
  const { createWorkspaceProductionTextDependencies } = await importDist('adapters', 'workspace-production-text-dependencies.js');
  const walDirectory = await mkdtemp(path.join(tmpdir(), 'jim-history-'));
  const host = createEchoTextContractHostProcess({ walDirectory });
  const deps = await createWorkspaceProductionTextDependencies(() => host);
  t.after(async () => {
    await deps.closeProductionText();
    await rm(walDirectory, { recursive: true, force: true });
  });
  const session = deps.productionTextSession;
  const opened = await session.openBuffer({
    bufferKey: 'history.txt', initialText: '', hostBasis: { kind: 'missing' }, atMs: 1,
  });
  assert.equal(opened.kind, 'opened');
  assert.ok(opened.history, 'native Open advertises the scoped reader');
  const { bufferId } = opened;
  const edit = await session.insertText({
    bufferId, basisHeadId: opened.textBasis.basisHeadId, startByte: { kind: 'utf8-byte-offset', value: 0 }, insertText: 'abc', atMs: 2,
  });
  assert.equal(edit.kind, 'applied');
  const before = deps.receiptLog.entries();
  const { basisHeadId } = edit.result.textBasis;
  const read = () => host.observeWindow({ bufferId, basisHeadId, startByte: 0, endByte: 3, maxBytes: 100 });
  const window = await read();
  assert.equal(window.text, 'abc');
  const result = await host.history.read({ ...opened.history, bufferId, basisHeadId, direction: newest, limit: 64 });
  assert.equal(result.kind, 'history-page');
  assert.deepEqual(result.rows.map((entry) => entry.receiptId), [edit.result.receiptId]);
  assert.equal(result.rows[0].admittedTickId, before.at(-1).admittedTickId);
  assert.equal(result.rows[0].action, 'replace-range');
  assert.equal(result.rows[0].decision, 'applied');
  assert.equal(result.binding, 'unverified');
  assert.deepEqual([result.undo, result.redo], [{ kind: 'unknown' }, { kind: 'unknown' }]);
  assert.equal(result.next, null);
  assert.deepEqual(deps.receiptLog.entries(), before);
  const after = await read();
  assert.equal(after.text, window.text);
  assert.equal(after.basisHeadId, basisHeadId);
  await host.history.release(opened.history.historyBinding);
  const refused = await host.history.read({ ...opened.history, bufferId, basisHeadId, direction: newest, limit: 64 });
  assert.equal(refused.code, 'history-denied');
});

test('history wire rejects malformed, excessive or inconsistent evidence without disclosing it', async () => {
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  const first = row('1');
  const malformed = [
    { worldlineId: id('a') }, { bufferId: id('b') }, { historyBinding: id('c') }, { basisHeadId: id('d') },
    { direction: 'oldest-first' }, { calls: 0 }, { calls: 5 }, { frontier: '08' }, { frontier: '18446744073709551616' },
    { next: id('f') }, { binding: 'verified' }, { undo: 'absent' }, { gaps: [] }, { payload: 'private' },
    { rows: [first, first] }, { rows: [row('1', 0n)] }, { rows: [row('1', 9n)] }, { rows: [row('1', 7n), row('2')] },
    { rows: [first, row('2'), row('3')] }, { rows: [{ ...first, receipt: id('9') + first.receipt.slice(64) }] },
    { rows: [{ ...first, receipt: first.receipt.slice(2) }] }, { rows: [{ ...first, operation: 2 ** 32 }] },
    { rows: [{ ...first, decision: 'accepted' }] }, { rows: [{ ...first, payload: 'private' }] },
    { rows: [first, { ...first, receipt: first.receipt.slice(0, -64) + id('b') }] },
  ];
  for (const patch of malformed) {
    assert.deepEqual(decodeHistoryPage(request, { ...page, ...patch }), { kind: 'obstructed', code: 'history-invalid' }, JSON.stringify(patch));
  }
  const resume = { frontier: page.frontier, handle: id('6') };
  assert.equal(decodeHistoryPage({ ...request, resume }, { ...page, frontier: '9' }).code, 'history-invalid');
  assert.equal(decodeHistoryPage({ ...request, resume }, { ...page, coverage: 'incomplete', next: resume.handle }).code, 'history-invalid');
});

test('history decodes exact u64 ticks, preserves ties and never labels an unknown decision or operation an applied edit', async () => {
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  for (const tick of [1n, 255n, 256n, 2n ** 53n + 1n, 2n ** 64n - 1n]) {
    const rows = [row('b', tick, 'rejected'), row('a', tick)];
    const decoded = decodeHistoryPage(request, { ...page, frontier: String(tick), rows });
    assert.equal(decoded.kind, 'history-page');
    assert.deepEqual(decoded.rows.map((entry) => entry.receipt), rows.map((entry) => entry.receipt));
    assert.deepEqual(decoded.rows.map((entry) => entry.decision), ['rejected', 'applied']);
    assert.equal(decoded.rows[0].admittedTickId, scope.worldlineId + ':' + tick + ':' + id('5'));
    assert.equal(decoded.rows[0].submissionId, id('b'));
  }
  const rows = [{ ...row('2'), operation: 999 }, row('1', 8n, 'unknown')];
  assert.deepEqual(decodeHistoryPage(request, { ...page, rows }).rows.map((entry) => entry.action), ['unspecified', 'unspecified']);
});

function model(headId = scope.basisHeadId, bufferId = scope.bufferId) {
  const basis = { headId, worldlineId: scope.worldlineId };
  const cache = { bufferId, textBasis: { basisHeadId: headId }, materialization: { key: { basis } } };
  return { activeBufferId: bufferId, textAuthority: { kind: 'opened', bufferId, cache } };
}

async function activate(read, release = async () => {}) {
  const { WorkspaceHistory } = await importDist('app', 'workspace', 'workspace-history.js');
  const history = new WorkspaceHistory({ read, release });
  const pending = { textAuthority: { kind: 'pending-open', requestId: 1 } };
  const { worldlineId, historyBinding, bufferId } = scope;
  const result = { kind: 'opened', bufferId, history: { worldlineId, historyBinding } };
  history.synchronize(pending, { type: 'text-open-result', requestId: 1, result }, model());
  return history;
}

test('each deliberate action spends one native read even for an empty partial page, preserving weaker evidence', async () => {
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  const reads = [];
  const history = await activate(async (input) => {
    reads.push(input);
    const partial = { coverage: 'incomplete', next: id('c'), calls: 4 };
    return decodeHistoryPage(input, { ...page, ...(input.resume ? {} : partial) });
  });
  for (const limit of [-1, 0, 0.5, 65, Infinity, NaN]) {
    assert.equal((await history.start(newest, limit)).code, 'history-invalid');
  }
  const first = await history.start(newest, 2);
  assert.deepEqual(reads, [request]);
  assert.equal(first.calls, 4);
  assert.deepEqual(first.rows, []);
  assert.equal(first.exhausted, false);
  assert.equal(first.coverage, 'incomplete');
  const last = await history.resume(1);
  assert.deepEqual(reads[1], { ...scope, limit: 1, resume: { frontier: '8', handle: id('c') } });
  assert.equal(last.exhausted, true);
  assert.equal(last.coverage, 'incomplete');
  assert.equal(last.providerCoverage, 'complete');
  assert.equal(last.binding, 'unverified');
  assert.equal(last.gaps, 'unknown');
  assert.equal((await history.resume(1)).code, 'history-stale');
  assert.equal(reads.length, 2);
});

test('history never publishes across activation, pending edits, basis changes or a superseding start', async () => {
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  const valid = decodeHistoryPage(request, { ...page, rows: [row('b')] });
  for (const next of [model(id('e')), model(id('2'), id('a')), { ...model(), activeBufferId: undefined },
    { ...model(), textAuthority: { ...model().textAuthority, pendingClientSeq: 0 } }]) {
    const deferred = Promise.withResolvers();
    const released = [];
    const history = await activate(() => deferred.promise, async (token) => released.push(token));
    const pending = history.start(newest, 1);
    history.synchronize(model(), {}, next);
    history.synchronize(next, {}, model());
    deferred.resolve(valid);
    assert.deepEqual(await pending, { kind: 'obstructed', code: 'history-stale' });
    if (next.activeBufferId !== scope.bufferId) {
      assert.deepEqual(released, [scope.historyBinding]);
      assert.equal((await history.start(newest, 1)).code, 'history-unavailable');
    }
  }
  const deferred = Promise.withResolvers();
  const history = await activate(() => deferred.promise);
  const first = history.start(newest, 1);
  const second = history.start(newest, 1);
  deferred.resolve({ kind: 'obstructed', code: 'history-denied' });
  assert.equal((await first).code, 'history-stale');
  assert.equal((await second).code, 'history-denied');
});

test('older hosts have no history and never trigger a probe', async () => {
  const { WorkspaceHistory } = await importDist('app', 'workspace', 'workspace-history.js');
  for (const port of [undefined, { read: assert.fail, release: assert.fail }]) {
    const history = new WorkspaceHistory(port);
    history.synchronize({}, {}, model());
    assert.deepEqual(await history.start(newest, 64), { kind: 'obstructed', code: 'history-unavailable' });
  }
});

test('selection uses full identity across reordering and preserves independent off-page evidence', async () => {
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  const { selectedHistoryEntry } = await importDist('ports', 'echo-history.js');
  const offPage = row('c').receipt;
  const rows = [row('b'), row('a')];
  const direction = 'oldest-first';
  const decoded = decodeHistoryPage({ ...request, direction }, { ...page, direction, rows: [...rows].reverse() });
  const entry = { ...decoded.rows[0], inverseOf: offPage };
  const undo = { kind: 'target', receipt: offPage };
  for (const redo of [{ kind: 'confirmed-absent' }, { kind: 'obstructed', reason: 'denied' }, { kind: 'unknown' }]) {
    const history = await activate(async () => ({ ...decoded, inverse: 'supported', rows: [entry, decoded.rows[1]], undo, redo }));
    const view = await history.start(direction, 2);
    assert.equal(selectedHistoryEntry(view, rows[1].receipt).inverseOf, offPage);
    assert.equal(selectedHistoryEntry(view, offPage), undefined);
    assert.deepEqual([view.undo, view.redo], [undo, redo]);
    assert.deepEqual(view.live, { bufferId: scope.bufferId, worldlineId: scope.worldlineId, basisHeadId: scope.basisHeadId, frontier: '8' });
  }
});

test('production app accepts an opened grant once and resumes a real traversal without logging history reads', async (t) => {
  const { createWorkspaceApp } = await importDist('adapters', 'workspace-app.js');
  const { createWorkspaceTextOpenCmd } = await importDist('app', 'workspace', 'workspace-text-commands.js');
  const { pendingWorkspaceTextOpen } = await importDist('app', 'workspace', 'workspace-text-authority.js');
  const { createEchoTextContractHostProcess } = await importDist('adapters', 'echo-text-contract-host-process.js');
  const { createWorkspaceProductionTextDependencies } = await importDist('adapters', 'workspace-production-text-dependencies.js');
  const home = await mkdtemp(path.join(tmpdir(), 'jim-history-app-'));
  const host = createEchoTextContractHostProcess({ walDirectory: home });
  const deps = await createWorkspaceProductionTextDependencies(() => host);
  t.after(async () => {
    await deps.closeProductionText();
    await rm(home, { recursive: true, force: true });
  });
  const app = createWorkspaceApp({ initialColumns: 80, initialRows: 24, initialWorkingDirectory: home, perfEnabled: false }, deps);
  const [initial] = app.init();
  const filePath = path.join(home, 'missing.txt');
  const open = (requestId) => createWorkspaceTextOpenCmd({
    requestId, filePath, editorFile: { loadEditorFile: () => ({ kind: 'missing', filePath }) },
    productionTextSession: deps.productionTextSession, atMs: 1,
  })();
  const first = await open(1);
  assert.equal(first.result.kind, 'opened');
  const bufferId = first.result.bufferId;
  const insert = (basisHeadId, insertText) => host.replaceRange({ bufferId, basisHeadId, startByte: 0, endByte: 0, insertText });
  const a = await insert(first.result.cache.textBasis.basisHeadId, 'a');
  const b = await insert(a.headId, 'b');
  assert.equal(b.kind, 'applied');
  const opened = await open(2);
  const pending = { ...initial, textAuthority: pendingWorkspaceTextOpen(initial.textRuntimeProfile, filePath, 2, 1) };
  app.update(first, pending);
  assert.equal((await deps.history.start(newest, 1)).code, 'history-unavailable');
  const [active] = app.update(opened, pending);
  assert.equal(active.activeBufferId, bufferId);
  const receipts = deps.receiptLog.entries();
  const newestPage = await deps.history.start(newest, 1);
  assert.equal(newestPage.kind, 'history-page');
  assert.equal(newestPage.live.basisHeadId, b.headId);
  assert.equal(newestPage.exhausted, false);
  assert.equal(newestPage.rows[0].receiptId, b.receiptId);
  const olderPage = await deps.history.resume(1);
  assert.equal(olderPage.rows[0].receiptId, a.receiptId);
  assert.deepEqual(olderPage.live, newestPage.live);
  assert.deepEqual(deps.receiptLog.entries(), receipts);
  assert.equal(Object.hasOwn(olderPage, 'historyBinding'), false);
  assert.equal(Object.hasOwn(olderPage, 'next'), false);
  assert.equal(Object.hasOwn(active.textAuthority, 'history'), false);
});

test('the adapter rejects invalid starts and partial resumes without spending a native call or exposing a denial payload', async () => {
  const { historyAdapter } = await importDist('adapters', 'echo-history-wire.js');
  const sent = [];
  const port = historyAdapter(async (message) => {
    sent.push(message);
    return { kind: 'obstructed', code: 'history-denied', rows: [row('a')], message: 'private' };
  });
  for (const patch of [
    { kind: 'replace' }, { requestId: 9 }, { limit: 0 }, { limit: 65 }, { historyBinding: id('A') },
    { resume: null }, { resume: { handle: id('4') } }, { resume: { frontier: 1, handle: id('4') } },
  ]) {
    assert.equal((await port.read({ ...request, ...patch })).code, 'history-invalid');
  }
  assert.deepEqual(sent, []);
  assert.deepEqual(await port.read(request), { kind: 'obstructed', code: 'history-denied' });
  assert.deepEqual(sent, [{ kind: 'history', ...request }]);
});

test('same-tick submissions must follow Echo order and name one commit, including after an intervening empty page', async () => {
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  const a = row('a');
  const b = row('b');
  const wrongCommit = { ...a, receipt: a.receipt.slice(0, 96) + id('9') + a.receipt.slice(160) };
  const wrongDigest = { ...a, receipt: a.receipt.slice(0, -64) + id('9') };
  for (const rows of [[a, b], [b, wrongCommit], [b, wrongDigest]]) {
    assert.equal(decodeHistoryPage(request, { ...page, rows }).code, 'history-invalid');
  }
  for (const final of [a, b, row('c'), wrongCommit, wrongDigest]) {
    const pages = [
      { ...page, rows: [b], coverage: 'incomplete', next: id('a') },
      { ...page, calls: 4, coverage: 'incomplete', next: id('b') },
      { ...page, rows: [final] },
    ];
    const history = await activate(async (input) => decodeHistoryPage(input, pages.shift()));
    assert.equal((await history.start(newest, 1)).rows.length, 1);
    assert.equal((await history.resume(1)).rows.length, 0);
    const last = await history.resume(1);
    if (final === a) assert.equal(last.rows[0].receipt, a.receipt);
    else assert.equal(last.code, 'history-invalid');
  }
});

test('history reads the observed admitted head even when the edit sequence is retained', async () => {
  const { WorkspaceTextIntentStatuses: status } = await importDist('app', 'workspace', 'workspace-buffer-durability.js');
  const { decodeHistoryPage } = await importDist('adapters', 'echo-history-wire.js');
  const reads = [];
  const history = await activate(async (input) => {
    reads.push(input);
    return decodeHistoryPage(input, { ...page, basisHeadId: input.basisHeadId });
  });
  const next = model(id('e'));
  const edit = (pendingIntentStatus, unobservedTextBasis) => ({
    ...next, textAuthority: { ...next.textAuthority, pendingClientSeq: 0, pendingIntentStatus, unobservedTextBasis },
  });
  const pending = edit(status.Submitted);
  const unseen = edit(status.Admitted, next.textAuthority.cache.textBasis);
  history.synchronize(model(), {}, pending);
  assert.equal((await history.start(newest, 2)).code, 'history-unavailable');
  history.synchronize(pending, {}, unseen);
  assert.equal((await history.start(newest, 2)).code, 'history-unavailable');
  assert.deepEqual(reads, []);
  history.synchronize(unseen, {}, edit(status.Admitted));
  assert.equal((await history.start(newest, 2)).exhausted, true);
  assert.deepEqual(reads, [{ ...request, basisHeadId: id('e') }]);
});
