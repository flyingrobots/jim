import assert from 'node:assert/strict';
import test from 'node:test';
import { replay } from './history.mts';

test('a second insertion sees the first split and the UTF-8 byte offset', () => {
  const full = 4096;
  const tail = 'b'.repeat(full - 1);
  const fill = '!'.repeat(full - Buffer.byteLength('Ω'));
  const rows = replay(Buffer.from('a' + tail), [
    { start: 1, end: 1, replacement: Buffer.from('Ω' + fill) },
    { start: 3, end: 3, replacement: Buffer.from('?') },
  ]);
  assert.equal(rows.text.toString(), 'aΩ?' + fill + tail);
  assert.deepEqual(rows.samples.map(row => row.leaves), [3, 5]);
  const [first, second] = rows.samples;
  assert.ok(first && second);
  assert.ok(second.bytes > first.bytes);
  assert.ok(second.edges > first.edges);
  assert.ok(second.nodes > first.nodes);
  assert.ok(second.occurrences > first.occurrences);
});

test('a refusal stops the replay with the failing edit and model reason', () => {
  const oversized = Buffer.alloc(4202, 'x');
  assert.throws(() => replay(Buffer.from('a'), [
    { start: 0, end: 0, replacement: oversized },
  ]), /edit 0: ResourceLimitExceeded at envelope: 4202 inserted bytes/);
});
