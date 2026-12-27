import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

const { createEchoWasmHost } = await import('../dist/adapters/web/echo-wasm-host.js');

const enc = new TextEncoder();
const dec = new TextDecoder();

/** A stand-in with Echo's contract: object bases, stale and unknown refusals, every call recorded. */
function fakeEcho(initial = 'hello\nworld') {
  let text = initial;
  let tick = 0;
  const calls = [];
  const history = [];
  const held = new Map();
  const digestOf = (t) => `d:${t}`;
  const basis = () => ({ digest: digestOf(text), worldlineTick: tick });
  held.set(`${digestOf(text)}@0`, true);
  const api = {
    edit_open: () => 1,
    edit_close: () => {},
    edit_read: (h, offset, limit) => {
      calls.push(['read', offset, limit]);
      const bytes = enc.encode(text);
      const end = Math.min(bytes.length, offset + limit);
      return { ok: true, view: { basis: basis(), text: dec.decode(bytes.subarray(offset,
        end)), offset, truncated: end < bytes.length, totalLen: bytes.length } };
    },
    edit_propose: (h, b, start, end, replacement) => {
      calls.push(['propose', b, start, end, replacement]);
      if (typeof b !== 'object' || typeof b.worldlineTick !== 'number') {
        return { ok: false, refusal: { kind: 'unknown_basis', message: 'string basis' } };
      }
      if (!held.has(`${b.digest}@${b.worldlineTick}`)) return { ok: false, refusal: { kind: 'unknown_basis', message: 'never held' } };
      if (b.digest !== digestOf(text) || b.worldlineTick !== tick) return { ok: false, refusal: { kind: 'stale_basis', message: 'moved' } };
      const bytes = enc.encode(text);
      if (end > bytes.length || start > end) return { ok: false, refusal: { kind: 'bad_range', message: 'range' } };
      const before = basis();
      text = dec.decode(bytes.subarray(0, start)) + replacement + dec.decode(bytes.subarray(end));
      tick += 1;
      held.set(`${digestOf(text)}@${tick}`, true);
      const committed = {
        receipt: { posture: 'committed', commitId: `c${tick}`, stateRootBefore: `r${tick - 1}`, stateRootAfter: `r${tick}`, worldlineTickAfter: tick },
        basisBefore: before, basisAfter: basis(), start, end, inserted: enc.encode(replacement).length,
      };
      history.push(committed);
      return { ok: true, committed };
    },
    edit_history: () => history.slice(),
  };
  return { api, calls, setText: (t) => { text = t; } };
}

async function open(echo, changes = []) {
  const port = createEchoWasmHost(echo.api, (path, text) => changes.push([path, text]));
  const opened = await port.openBuffer({ bufferKey: 'k', initialText: 'hello\nworld',
    projectionPath: '/w/a.rs', hostBasis: { kind: 'file', sha256: 'x', byteLength: 11 } });
  return { port, opened };
}

describe('Echo wasm host', () => {
  it('opens a buffer and observes text read back from Echo, not from a page copy', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    assert.equal(opened.kind, 'opened');
    echo.setText('changed behind the page');
    const stale = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 23, maxBytes: 100 });
    assert.equal(stale.kind, 'obstructed');
    const seen = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: 'd:changed behind the page@0', startByte: 0, endByte: 23, maxBytes: 100 });
    assert.equal(seen.text, 'changed behind the page');
  });

  it('proposes with the basis object and returns the Echo receipt', async () => {
    const echo = fakeEcho();
    const changes = [];
    const { port, opened } = await open(echo, changes);
    const out = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(out.kind, 'applied');
    assert.equal(out.receiptId, 'c1');
    const proposal = echo.calls.find((c) => c[0] === 'propose');
    assert.equal(typeof proposal[1], 'object');
    assert.equal(proposal[1].worldlineTick, 0);
    assert.deepEqual(changes.at(-1), ['/w/a.rs', 'Jello\nworld']);
  });

  it('refuses an edit whose basis is not the head the caller observed, before proposing (#578)', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const first = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(first.kind, 'applied');
    const stale = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 1, endByte: 2, insertText: 'X' });
    assert.equal(stale.kind, 'obstructed');
    assert.equal(stale.code, 'stale-basis');
    assert.equal(echo.calls.filter((c) => c[0] === 'propose').length, 1);
    const view = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(view.text, 'Jello\nworld');
    const missing = await port.replaceRange({ bufferId: opened.bufferId, startByte: 1, endByte: 2, insertText: 'X' });
    assert.equal(missing.code, 'stale-basis');
    const current = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 1, endByte: 2, insertText: 'E' });
    assert.equal(current.kind, 'applied');
  });

  it('takes the latest basis from each result, so consecutive edits succeed', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const first = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    const second = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 1, endByte: 2, insertText: 'E' });
    assert.equal(second.kind, 'applied');
    assert.equal(echo.calls.filter((c) => c[0] === 'propose')[1][1].worldlineTick, 1);
  });

  it('maps Echo refusals to obstructions and leaves the text alone', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const bad = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 999, insertText: 'x' });
    assert.equal(bad.kind, 'obstructed');
    assert.equal(bad.code, 'invalid-request');
    const view = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(view.text, 'hello\nworld');
  });

  it('leaves the text unchanged after a stale refusal and still accepts the next edit', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const first = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    const propose = echo.api.edit_propose;
    echo.api.edit_propose = () => ({ ok: false, refusal: { kind: 'stale_basis', message: 'moved' } });
    const refused = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 1, endByte: 2, insertText: 'X' });
    assert.equal(refused.kind, 'obstructed');
    assert.equal(refused.code, 'stale-basis');
    const head = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: 'd:Jello\nworld@1', startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(head.text, 'Jello\nworld');
    echo.api.edit_propose = propose;
    const next = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 1, endByte: 2, insertText: 'E' });
    assert.equal(next.kind, 'applied');
  });

  it('refuses a read at an old head and at a head never held as stale-basis', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    for (const head of [opened.headId, 'ab'.repeat(32)]) {
      const out = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: head, startByte: 0, endByte: 1, maxBytes: 1 });
      assert.equal(out.kind, 'obstructed');
      assert.equal(out.code, 'stale-basis');
    }
  });

  it('maps too_large and echo refusals to obstructions', async () => {
    for (const [kind, code] of [['too_large', 'too-large'], ['echo', 'echo-refused']]) {
      const echo = fakeEcho();
      echo.api.edit_propose = () => ({ ok: false, refusal: { kind, message: kind } });
      const { port, opened } = await open(echo);
      const out = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'x' });
      assert.equal(out.kind, 'obstructed');
      assert.equal(out.code, code);
    }
  });

  it('turns a throw from Echo into an obstruction, not an exception', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    echo.api.edit_read = () => { throw new Error('closed handle'); };
    const out = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, maxBytes: 1 });
    assert.equal(out.kind, 'obstructed');
    assert.equal(out.code, 'echo-refused');
  });

  it('reports the receipt when the read-back after a commit fails', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    echo.api.edit_read = () => { throw new Error('closed handle'); };
    const out = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(out.kind, 'applied');
    assert.equal(out.receiptId, 'c1');
  });

  it('never presents a locally built identity as Echo provenance', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const seen = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(seen.kind, 'observed');
    assert.deepEqual(seen.provenance, { kind: 'host-local', echoIssued: false });
    for (const field of ['worldlineId', 'readingId', 'observerPlanId', 'packageArtifactHash']) {
      assert.match(seen[field], /^host-local:/, `${field} must be labelled host-local`);
    }
  });

  it('keeps distinct buffers distinct in the identities it reports', async () => {
    const echo = fakeEcho();
    const port = createEchoWasmHost(echo.api);
    const file = { kind: 'file', sha256: 'x', byteLength: 11 };
    const a = await port.openBuffer({ bufferKey: 'a', initialText: 'hello\nworld', projectionPath: null, hostBasis: file });
    const b = await port.openBuffer({ bufferKey: 'b', initialText: 'hello\nworld', projectionPath: null, hostBasis: file });
    const ask = (o) => port.observeWindow({ bufferId: o.bufferId, basisHeadId: o.headId, startByte: 0, endByte: 11, maxBytes: 100 });
    const [seenA, seenB] = [await ask(a), await ask(b)];
    assert.notEqual(seenA.worldlineId, seenB.worldlineId);
    assert.notEqual(seenA.readingId, seenB.readingId);
  });

  it('records host-local identities as host-local in the workspace session, never as Echo evidence', async () => {
    const { createWorkspaceProductionTextSession } = await import('../dist/adapters/workspace-production-text-session.js');
    const echo = fakeEcho();
    const session = createWorkspaceProductionTextSession(createEchoWasmHost(echo.api));
    const opened = await session.openBuffer({ bufferKey: 'k', initialText: 'hello\nworld', projectionPath: null, hostBasis: { kind: 'missing' }, atMs: 1 });
    const out = await session.observeWindow({
      bufferId: opened.bufferId,
      basisHeadId: opened.textBasis.basisHeadId,
      byteRange: { startByte: { kind: 'utf8-byte-offset', value: 0 }, endByte: { kind: 'utf8-byte-offset', value: 11 } },
      aperture: { maxBytes: 100, cursorLine: 0, viewportLineCount: 10 },
      atMs: 2,
    });
    assert.equal(out.kind, 'observed', JSON.stringify(out));
    const materialization = out.observed.value.materialization;
    assert.equal(materialization.identitySource, 'host-local');
    assert.match(materialization.key.basis.worldlineId, /^host-local:/);
    assert.match(out.observed.evidence.readingId, /^host-local:/);
    const key = materialization.key;
    for (const value of [key.observerPlanId, key.policyDigest, key.coordinateDigest, key.cacheKeyDigest]) {
      assert.match(value, /^host-local:/);
    }
    assert.match(out.observed.value.projection.basis.worldlineId, /^host-local:/);
  });

  it('treats an observation with no stated provenance as not Echo-issued', async () => {
    const { createWorkspaceProductionTextSession } = await import('../dist/adapters/workspace-production-text-session.js');
    const host = {
      openBuffer: async () => { throw new Error('unused'); },
      replaceRange: async () => { throw new Error('unused'); },
      declareCheckpoint: async () => { throw new Error('unused'); },
      observeWindow: async () => ({
        kind: 'observed', worldlineId: 'w', readingId: 'r', observerPlanId: 'o', packageArtifactHash: 'p', bufferId: 'b',
        basisHeadId: 'h', rootNodeId: null, byteLength: 1, lineCount: 1, startByte: 0, endByte: 1, text: 'a',
        lines: [{ lineNumber: 0, startByte: 0, endByte: 1 }], support: [], resolvedWorldlineTick: 0, commitHash: 'h',
      }),
    };
    const out = await createWorkspaceProductionTextSession(host).observeWindow({
      bufferId: 'b', basisHeadId: 'h',
      byteRange: { startByte: { kind: 'utf8-byte-offset', value: 0 }, endByte: { kind: 'utf8-byte-offset', value: 1 } },
      aperture: { maxBytes: 10, cursorLine: 0, viewportLineCount: 5 }, atMs: 1,
    });
    assert.equal(out.kind, 'observed', JSON.stringify(out));
    assert.equal(out.observed.value.materialization.identitySource, 'host-local');
  });

  it('keeps the committed byte length when the read-back after a commit fails', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    echo.api.edit_read = () => { throw new Error('closed handle'); };
    const out = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 11, insertText: 'J' });
    assert.equal(out.kind, 'applied');
    assert.equal(out.byteLength, 1);
  });

  it('refuses a truncated read instead of reporting partial text as the whole buffer', async () => {
    const echo = fakeEcho();
    const { port, opened } = await open(echo);
    const read = echo.api.edit_read;
    echo.api.edit_read = (h, o, l) => {
      const r = read(h, o, l);
      return { ok: true, view: { ...r.view, truncated: true } };
    };
    const out = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 11, maxBytes: 100 });
    assert.equal(out.kind, 'obstructed');
    assert.equal(out.code, 'too-large');
  });
});

it('keeps the committed receipt when the change listener throws', async () => {
  const { port, opened } = await open(fakeEcho(), { push() { throw new Error('listener failed'); } });
  const out = await port.replaceRange({
    bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J',
  });
  assert.equal(out.kind, 'applied');
  assert.equal(out.receiptId, 'c1');
});
