import assert from 'node:assert/strict';
import { test } from 'node:test';
import { modelTinyPasses, reconcileTinyPasses } from '../scripts/jim-metrics/ledger-passes.ts';
import { HistoryLedger } from '../scripts/jim-metrics/history-ledger.ts';
import type { MetadataFile } from '../scripts/jim-metrics/wal-metadata.ts';

const pin = '60bc1f2e37bf5db40111622dd5666c53329574e5';
const digest = (n: number) => n.toString(16).padStart(64, '0');
const launch = { echoPin: pin, writer: 17, release: digest(50) };
const open = { sequence: 0, basis: digest(30), terminal: null };
const frame = (n: number) => ({
  sequence: n, basis: digest(n + 30),
  terminal: { attempt: digest(n), receipt: digest(1000 + n), release: launch.release, order: n },
});

// Independent fixture encoder follows Echo Command::encode; no invocation bytes may be read.
class Fixture {
  image = Buffer.alloc(0);
  payloads: [number, number][] = [];
  genesis() {
    this.image = Buffer.concat([Buffer.from('EORLM001'), Buffer.alloc(32, 5), Buffer.alloc(32, 6)]);
  }
  append(n: number, size: number) {
    const previous = this.image.subarray(0, -32);
    const fields = Buffer.alloc(85);
    fields[0] = 1;
    Buffer.from(digest(3), 'hex').copy(fields, 1);
    Buffer.from(digest(n), 'hex').copy(fields, 41);
    fields.writeBigUInt64BE(BigInt(n - 1), 73);
    fields.writeUInt32BE(size, 81);
    this.payloads.push([previous.length + fields.length, previous.length + fields.length + size]);
    this.image = Buffer.concat([previous, fields, Buffer.alloc(size, 65), Buffer.from(digest(n + 10), 'hex'), Buffer.from(digest(n + 21), 'hex')]);
  }
  existingBytes() { return this.image.length || null; }
  visit<T>(inspect: (file: MetadataFile) => T) {
    return inspect({ bytes: this.image.length, read: (pos, len) => {
      assert.ok(len <= 85 && this.payloads.every(([start, end]) => pos >= end || pos + len <= start), 'read bounded metadata only');
      return this.image.subarray(pos, pos + len);
    } });
  }
}

function fresh() {
  const source = new Fixture();
  const ledger = new HistoryLedger(source, launch);
  source.genesis();
  const initial = ledger.open(open);
  return { source, ledger, initial };
}

for (const [n, nth, session, cold] of [[0, 0, 0, 0], [1, 2, 2, 1], [10, 20, 110, 55],
  [100, 200, 10100, 5050], [300, 600, 90300, 45150]] satisfies [number, number, number, number][]) {
  test('metadata-only accounting and cold replay at ' + n, () => {
    const { source, ledger, initial } = fresh();
    let wal = 72, total = wal;
    let result = initial;
    for (let i = 1; i <= n; i++) {
      source.append(i, i + 1);
      result = ledger.accept(launch, frame(i));
      wal += 117 + i + 1;
      total += wal;
      assert.equal(result.invocationBytes, i + 1);
      assert.equal(result.retainedRecordBytes, 117 + i + 1);
    }
    const reopened = ledger.reopen({ ...launch, writer: 18 }, n ? frame(n) : open);
    assert.deepEqual(result.accounting, { walBytes: wal, cumulativeLogicalWrites: total });
    assert.equal(result.preexistingBytes, 0);
    assert.equal(result.genesisImageBytes, 72);
    assert.equal(result.commandReplacementBytes, total - 72);
    assert.deepEqual(result.sourceDerived, { nthCommand: nth, session, coldRecovery: cold });
    assert.equal(reopened.replayedRecords, n);
    assert.equal(reopened.derivedGenesisExecutions, cold);
    assert.deepEqual(reopened.accounting, result.accounting);
  });
}

const cases = [
  ['resolve', (b: Buffer) => { b[40] = 2; }],
  ['transfer', (b: Buffer) => { b[40] = 0; }],
  ['changed epoch', (b: Buffer) => b.writeBigUInt64BE(1n, 73)],
  ['foreign attempt', (b: Buffer) => { b[81] = 99; }],
  ['historical basis', (b: Buffer) => b.writeBigUInt64BE(9n, 113)],
  ['corrupt invocation length', (b: Buffer) => b.writeUInt32BE(4900, 121)],
  ['changed genesis stamp', (b: Buffer) => { b[10] = 99; }],
  ['changed magic', (b: Buffer) => { b[0] = 99; }],
] satisfies [string, (bytes: Buffer) => void][];
for (const [name, damage] of cases) {
  test('rejects ' + name, () => {
    const { source, ledger } = fresh();
    source.append(1, 4);
    damage(source.image);
    assert.throws(() => ledger.accept(launch, frame(1)), /ledger/u);
  });
}

test('missing stamp, dropped ordinal, retry and different launch cannot start a new trace', () => {
  for (const fault of ['stamp', 'gap', 'retry', 'writer', 'pin', 'release', 'conflict']) {
    const { source, ledger } = fresh();
    source.append(1, 4);
    ledger.accept(launch, frame(1));
    source.append(2, 5);
    if (fault === 'stamp') source.image = Buffer.concat([source.image.subarray(0, -64), source.image.subarray(-32)]);
    const bound = { ...launch };
    if (fault === 'writer') bound.writer++;
    if (fault === 'pin') bound.echoPin = digest(2);
    if (fault === 'release') bound.release = digest(7);
    const reply = frame(fault === 'gap' ? 3 : 2);
    if (fault === 'retry') reply.terminal.attempt = frame(1).terminal.attempt;
    if (fault === 'conflict') reply.terminal.order++;
    assert.throws(() => ledger.accept(bound, reply), /ledger/u, fault);
    assert.throws(() => ledger.accept(launch, frame(2)), /ledger/u, 'failure invalidates trace: ' + fault);
  }
});

test('cold reopen checks the entire prefix, final seal and recovered terminal under a fresh writer', () => {
  for (const fault of ['historical-stamp', 'fence', 'seal', 'terminal', 'writer']) {
    const { source, ledger } = fresh();
    source.append(1, 1);
    ledger.accept(launch, frame(1));
    source.append(2, 2);
    ledger.accept(launch, frame(2));
    if (fault === 'historical-stamp') source.image[126] = 90;
    if (fault === 'fence') source.image[42] = 44;
    if (fault === 'seal') source.image[source.image.length - 1] = 99;
    const reply = frame(2);
    if (fault === 'terminal') reply.terminal.receipt = digest(77);
    assert.throws(() => ledger.reopen({ ...launch, writer: fault === 'writer' ? 17 : 18 }, reply), /ledger/u, fault);
  }
});

test('preexisting records and unsupported formats cannot acquire a fresh evidence series', () => {
  const source = new Fixture();
  source.genesis();
  assert.throws(() => new HistoryLedger(source, launch), /preexisting image bytes: 72/u);
  assert.throws(() => new HistoryLedger(new Fixture(), { ...launch, echoPin: digest(4) }), /ledger/u);
});

test('cold record IDs independently match the ordered stamp read after every fresh attempt', () => {
  const { source, ledger } = fresh();
  source.append(1, 4);
  assert.equal(ledger.accept(launch, frame(1)).recordId, digest(11));
  source.append(2, 6);
  assert.equal(ledger.accept(launch, frame(2)).recordId, digest(12));
  const recovered = ledger.reopen({ ...launch, writer: 18 }, frame(2));
  assert.deepEqual(recovered.recordIds, [digest(11), digest(12)]);
});

test('a refused later input leaves the last durable prefix available to cold inspection only', () => {
  const { source, ledger } = fresh();
  source.append(1, 3);
  ledger.accept(launch, frame(1));
  assert.throws(() => ledger.accept(launch, { ...frame(2), terminal: null }), /ledger/u);
  const nextLaunch = { ...launch, writer: 18 };
  assert.equal(ledger.reopen(nextLaunch, frame(1)).replayedRecords, 1);
  source.append(2, 3);
  assert.throws(() => ledger.accept(nextLaunch, frame(2)), /trace stopped/u);
});

test('the synthetic two-toggle trace matches the guarded released host byte for byte in its counts', () => {
  // Measured with the pinned --jim host on aA; only the invocation lengths seed the independent fixture encoder.
  const { source, ledger } = fresh();
  source.append(1, 1217);
  const first = ledger.accept(launch, frame(1));
  source.append(2, 1285);
  const second = ledger.accept(launch, frame(2));
  const recovered = ledger.reopen({ ...launch, writer: 18 }, frame(2));
  assert.deepEqual(first.accounting, { walBytes: 1406, cumulativeLogicalWrites: 1478 });
  assert.deepEqual(second.accounting, { walBytes: 2808, cumulativeLogicalWrites: 4286 });
  assert.equal(second.commandReplacementBytes, 4214);
  assert.ok(first.recordId && second.recordId);
  const ids = [first.recordId, second.recordId];
  const independent = reconcileTinyPasses(modelTinyPasses(ids, recovered.recordIds), ids);
  assert.deepEqual(independent, second.sourceDerived);
  assert.equal(independent.coldRecovery, recovered.derivedGenesisExecutions);
  assert.equal(recovered.replayedRecords, 2);
  assert.equal(recovered.derivedGenesisExecutions, 3);
});

test('a terminal timeout stops live inference while preserving verified prefix recovery', () => {
  const { ledger } = fresh();
  ledger.stop();
  assert.deepEqual(ledger.reopen({ ...launch, writer: 18 }, open).recordIds, []);
  assert.throws(() => ledger.accept({ ...launch, writer: 18 }, frame(1)), /trace stopped/u);
});

test('only a proposal tag and the exact invocation length survive exhaustive single-byte field mutations', () => {
  // Immutable two-field corpus: all byte values at the tag and low length byte, with an unchanged four-byte invocation.
  for (const [offset, valid] of [[40, 1], [124, 4]] satisfies [number, number][]) {
    for (let value = 0; value <= 255; value++) {
      const { source, ledger } = fresh();
      source.append(1, 4);
      source.image[offset] = value;
      const accept = () => ledger.accept(launch, frame(1));
      if (value === valid) assert.equal(accept().invocationBytes, 4);
      else assert.throws(accept, /ledger/u, 'field ' + offset + ', byte ' + value);
    }
  }
});

test('a resolve record or a truncated image cannot direct a metadata read into invocation bytes', () => {
  for (const fault of ['resolve', 'truncated']) {
    const { source, ledger } = fresh();
    source.append(1, 100);
    if (fault === 'resolve') {
      source.image[40] = 2;
      // Resolve omits Propose.at. Its payload starts eight bytes earlier.
      source.payloads = [[117, 217]];
    } else source.image = source.image.subarray(0, 200);
    assert.throws(() => ledger.accept(launch, frame(1)), /ledger/u, fault);
  }
});

test('a longer replacement for an earlier proposal cannot move a live metadata read into its payload', () => {
  const { source, ledger } = fresh();
  for (const n of [1, 2]) {
    source.append(n, 3);
    ledger.accept(launch, frame(n));
  }
  source.genesis();
  source.payloads = [];
  source.append(1, 400);
  source.append(2, 3);
  source.append(3, 3);
  assert.throws(() => ledger.accept(launch, frame(3)), /history ledger: proposal length/u);
});
