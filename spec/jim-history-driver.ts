import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HistoryDriver, HistoryFrame } from '../scripts/jim-metrics/history-driver.ts';
import type { HistoryEvent } from '../scripts/jim-metrics/history-driver.ts';
import { HistoryProof, legacyDigest } from '../scripts/jim-metrics/history-proof.ts';
import { TerminalSession } from '../scripts/jim-metrics/session.ts';
import { Status } from '../scripts/jim-metrics/timing.ts';
import { walFormat, type MetadataFile } from '../scripts/jim-metrics/wal-metadata.ts';

const source = legacyDigest('aA');
const h = (n: number) => n.toString(16).padStart(64, '0');
const release = h(500);
function event(n: number, writer: number): HistoryEvent {
  return { writer, requestBasis: n ? h(10) : null, requestSequence: n || null, reply: {
    kind: 'projection', sequence: n, basis: h(10 + n), text: n ? 'AA' : 'aA', register: n ? 'a' : '', cursor: 0, mode: 'normal', pending: '',
    edit: n ? { priorHead: h(100), head: h(101) } : null,
    evidence: n ? { order: n, release, attempt: h(1), receipt: h(2) } : null,
  } };
}

function sourceFixture() {
  const genesis = Buffer.concat([Buffer.from('EORLM001'), Buffer.alloc(32, 3), Buffer.alloc(32, 4)]);
  // One encoded proposal naming attempt 1, parent 0, followed by one invocation byte.
  const proposal = Buffer.alloc(85);
  proposal[0] = 1;
  Buffer.from(h(1), 'hex').copy(proposal, 41);
  proposal.writeUInt32BE(1, 81);
  const image = Buffer.concat([genesis.subarray(0, 40), proposal, Buffer.alloc(1), Buffer.alloc(32, 5), Buffer.alloc(32, 6)]);
  let bytes = Buffer.alloc(0);
  return { genesis() { bytes = genesis; }, edit() { bytes = image; },
    existingBytes: () => bytes.length || null,
    visit<T>(inspect: (file: MetadataFile) => T) { return inspect({ bytes: bytes.length, read: (p, length) => bytes.subarray(p, p + length) }); } };
}
const genesisLine = 'aA\nnormal  graph rope  cursor 0  register   pending   ^C quit\n';
const editLine = 'AA\nnormal  graph rope  cursor 0  register a  pending   ^C quit\n';
test('physical toggle, full frame, observed proposal and physical shutdown share one measured session', () => {
  const image = sourceFixture();
  const proof = new HistoryProof(image, walFormat.pin, release);
  let tick = 0, ordinal = 0;
  const observations = { sourceDigest: () => source, next: () => event(ordinal++, 17),
    verification: () => ({ beginNs: 3, endNs: 4, readBytes: 2 }) };
  const fail = () => assert.fail('unexpected cancellation');
  const driver = new HistoryDriver({ index: 0, start: 0, end: 1, recovery: false }, observations, proof, fail);
  const port = new TerminalSession(() => ++tick, driver, fail);
  const keys: string[] = [];
  port.release();
  port.attach({ pid: 11, write: b => { keys.push(Buffer.from(b).toString()); return true; }, end: fail });
  image.genesis();
  port.bytes(Buffer.from('\x1b[?2004h'));
  assert.deepEqual(keys, []);
  port.bytes(Buffer.from(genesisLine));
  assert.deepEqual(keys, ['~']);
  image.edit();
  port.bytes(Buffer.from(editLine.replaceAll('\n', '\r\n')));
  assert.deepEqual(keys, ['~', '\x03']);
  port.bytes(Buffer.from('\x1b[?2004l'));
  port.finish(Status.Missing);
  assert.deepEqual(port.faults, []);
  assert.deepEqual(driver.entries.map(row => [row.predecessor, row.state?.head, row.command.receipt]), [[h(10), h(11), h(2)]]);
  assert.equal(proof.costs[0]?.sourceDerived.nthCommand, 2);
  const cold = event(1, 18);
  cold.requestBasis = null;
  cold.requestSequence = null;
  const reopened = proof.open(cold, source, 1);
  assert.deepEqual(reopened.recordIds, [Buffer.alloc(32, 5).toString('hex')]);
});

test('a changed cold head or register fails before permitting another edit', () => {
  for (const field of ['edit', 'register']) {
    const image = sourceFixture();
    const proof = new HistoryProof(image, walFormat.pin, release);
    image.genesis();
    proof.open(event(0, 17), source, 0);
    image.edit();
    proof.accept(event(1, 17), source, 1, 2);
    const cold = event(1, 18);
    cold.requestBasis = null;
    cold.requestSequence = null;
    assert.ok(cold.reply.kind === 'projection' && cold.reply.edit);
    if (field === 'edit') cold.reply.edit.head = h(102);
    else cold.reply.register = 'A';
    assert.throws(() => proof.open(cold, source, 1), /mismatch/u);
  }
});

test('only a complete, wire-correlated refusal line counts as a refused frame', () => {
  const refused = { ...event(1, 17), reply: { kind: 'obstructed', code: 'key-obstructed', message: 'Jim refused the request' } } satisfies HistoryEvent;
  const line = Buffer.from('key-obstructed Jim refused the request\r\n');
  const noOp = () => {};
  for (let cut = 1; cut < line.length; cut++) {
    const frame = new HistoryFrame(1, false, () => refused, noOp);
    assert.equal(frame.feed(line.subarray(0, cut)), null);
    assert.equal(frame.feed(line.subarray(cut)), Status.Refused);
  }
  const wrong = new HistoryFrame(1, false, () => event(1, 17), noOp);
  assert.equal(wrong.feed(line), Status.Unmatched);
});
