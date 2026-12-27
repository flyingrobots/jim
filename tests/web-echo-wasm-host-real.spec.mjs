import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const dir = new URL('../web-demo/vendor/echo/', import.meta.url);
const echo = await import(new URL('warp_wasm.js', dir).href);
echo.initSync({ module: readFileSync(new URL('warp_wasm_bg.wasm', dir)) });
const { createEchoWasmHost } = await import('../dist/adapters/web/echo-wasm-host.js');

const HOST_BASIS = { kind: 'file', sha256: 'x', byteLength: 11 };

async function open(api = echo) {
  const port = createEchoWasmHost(api);
  const opened = await port.openBuffer({ bufferKey: `k${Math.random()}`, initialText: 'hello\nworld', projectionPath: '/w/a.rs', hostBasis: HOST_BASIS });
  assert.equal(opened.kind, 'opened');
  return { port, opened };
}

const textOf = async (port, bufferId, headId) => {
  const out = await port.observeWindow({ bufferId, basisHeadId: headId, startByte: 0, endByte: 11, maxBytes: 64 });
  assert.equal(out.kind, 'observed');
  return out.text;
};

describe('the adapter against the real vendored warp-wasm module', () => {
  it('commits an edit through Echo with a receipt and a new tick', async () => {
    const { port, opened } = await open();
    const out = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(out.kind, 'applied');
    assert.equal(out.admittedTickId, 'echo-tick-1');
    assert.ok(out.receiptId.length > 0);
    assert.notEqual(out.headId, opened.headId);
    assert.equal(await textOf(port, opened.bufferId, out.headId), 'Jello\nworld');
  });

  it('refuses a stale basis from Echo, leaves the text alone, and recovers on the next edit', async () => {
    let stale;
    const proposing = {
      ...echo,
      edit_open: echo.edit_open,
      edit_propose: (handle, basis, start, end, text) => echo.edit_propose(handle, stale ?? basis, start, end, text),
    };
    const { port, opened } = await open(proposing);
    const first = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(first.kind, 'applied');
    stale = { digest: opened.headId.split('@')[0], worldlineTick: 0 };
    const refused = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 1, endByte: 2, insertText: 'X' });
    assert.equal(refused.kind, 'obstructed');
    assert.equal(refused.code, 'stale-basis');
    assert.equal(await textOf(port, opened.bufferId, first.headId), 'Jello\nworld');
    stale = undefined;
    const next = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: first.headId, startByte: 1, endByte: 2, insertText: 'E' });
    assert.equal(next.kind, 'applied');
    assert.ok(Number(next.admittedTickId.split('-').at(-1)) > 1, 'the tick advanced past the first edit');
    assert.equal(await textOf(port, opened.bufferId, next.headId), 'JEllo\nworld');
  });

  it('refuses an unknown basis and a bad range, and keeps accepting edits', async () => {
    let basis;
    const proposing = { ...echo, edit_propose: (h, b, s, e, t) => echo.edit_propose(h, basis ?? b, s, e, t) };
    const { port, opened } = await open(proposing);
    basis = { digest: 'ab'.repeat(32), worldlineTick: 5 };
    const unknown = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'x' });
    assert.equal(unknown.code, 'unknown-basis');
    basis = undefined;
    const bad = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 999, insertText: 'x' });
    assert.equal(bad.kind, 'obstructed');
    const ok = await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    assert.equal(ok.kind, 'applied');
  });

  it('refuses a read at an old head as stale-basis', async () => {
    const { port, opened } = await open();
    await port.replaceRange({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, insertText: 'J' });
    const out = await port.observeWindow({ bufferId: opened.bufferId, basisHeadId: opened.headId, startByte: 0, endByte: 1, maxBytes: 1 });
    assert.equal(out.kind, 'obstructed');
    assert.equal(out.code, 'stale-basis');
  });
});
