import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

const api = await importDist('domain', 'graph-rope-contract.js');
const invalid = { ok: false, code: api.COORDINATE_VALIDATION_ERROR_INVALID_COORDINATE };

function unwrap(result) {
  assert.equal(result.ok, true);
  return result.value;
}

function byte(value) {
  return unwrap(api.makeByteOffset(value));
}

function units(value) {
  return unwrap(api.makeUtf16Offset(value));
}

function cursor(line, column) {
  return api.makeLineColumn(unwrap(api.makeZeroBasedLineIndex(line)), units(column));
}

// Hand-counted rows keep inverse errors from cancelling in a round trip.
function checkPositions(text, rows) {
  for (const [bytes, utf16, line, column] of rows) {
    const at = cursor(line, column);
    const storage = byte(bytes);
    const offset = units(utf16);
    const context = JSON.stringify({ text, bytes, utf16, line, column });
    assert.deepEqual(unwrap(api.byteOffsetFromUtf16Offset(text, offset)), storage, context);
    assert.deepEqual(unwrap(api.utf16OffsetFromByteOffset(text, storage)), offset, context);
    assert.deepEqual(unwrap(api.lineColumnFromByteOffset(text, storage)), at, context);
    assert.deepEqual(unwrap(api.lineColumnFromUtf16Offset(text, offset)), at, context);
    assert.deepEqual(unwrap(api.byteOffsetFromLineColumn(text, at)), storage, context);
    assert.deepEqual(unwrap(api.utf16OffsetFromLineColumn(text, at)), offset, context);
  }
}

test('removing the scalar between CR and LF hides only the interior cursor position', () => {
  const left = 'é\r';
  const right = '\n😀';
  checkPositions(left + '中' + right, [[3, 2, 1, 0], [6, 3, 1, 1], [7, 4, 2, 0]]);
  const joined = left + right;
  checkPositions(joined, [[2, 1, 0, 1], [4, 3, 1, 0], [8, 5, 1, 2]]);
  const seamByte = byte(3);
  const seamOffset = units(2);
  assert.deepEqual(unwrap(api.byteOffsetFromUtf16Offset(joined, seamOffset)), seamByte);
  assert.deepEqual(unwrap(api.utf16OffsetFromByteOffset(joined, seamByte)), seamOffset);
  assert.deepEqual(api.lineColumnFromByteOffset(joined, seamByte), invalid);
  assert.deepEqual(api.lineColumnFromUtf16Offset(joined, seamOffset), invalid);
  assert.deepEqual(api.byteOffsetFromLineColumn(joined, cursor(0, 2)), invalid);
});

test('replacing a two-byte scalar with four bytes shifts the suffix and rejects interior bytes', () => {
  const before = '中é界';
  const after = before.replace('é', '😀');
  checkPositions(before, [[3, 1, 0, 1], [5, 2, 0, 2], [8, 3, 0, 3]]);
  checkPositions(after, [[3, 1, 0, 1], [7, 3, 0, 3], [10, 4, 0, 4]]);
  for (const interior of [1, 2, 4, 5, 6, 8, 9]) {
    assert.deepEqual(api.utf16OffsetFromByteOffset(after, byte(interior)), invalid);
    assert.deepEqual(api.lineColumnFromByteOffset(after, byte(interior)), invalid);
  }
});

test('UTF-16 columns admit scalar boundaries within combining and ZWJ sequences', () => {
  const text = '\ne\u0301👩\u200d💻';
  checkPositions(text, [
    [1, 1, 1, 0], [2, 2, 1, 1], [4, 3, 1, 2],
    [8, 5, 1, 4], [11, 6, 1, 5], [15, 8, 1, 7],
  ]);
  for (const column of [3, 6]) {
    assert.deepEqual(api.byteOffsetFromLineColumn(text, cursor(1, column)), invalid);
    assert.deepEqual(api.utf16OffsetFromLineColumn(text, cursor(1, column)), invalid);
  }
});
