// Test-only agent transport. Passing a module delegates request construction
// and response decoding to compiled WASM. The pipes carry identical frames.
import { readFileSync, writeFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const SCOPE = 137;
const RECEIPT = 176;
const ROW = RECEIPT + 5;
const START = 1;
const DENIED = 0;
const COMPLETE = 1;
const INCOMPLETE = 2;
const APPLIED = 1;
const HEADER = 3;

function query(scope: Buffer, limit: number): Buffer {
  assert.equal(scope.length, SCOPE);
  assert.ok(Number.isInteger(limit) && limit > 0 && limit <= 64);
  const budget = Buffer.alloc(3);
  budget.writeUInt8(limit);
  budget.writeUInt16LE(limit * ROW, 1);
  return Buffer.concat([Buffer.from([START]), scope, budget]);
}

function summary(response: Buffer): Buffer {
  if (response[0] === DENIED) {
    assert.equal(response.length, 1);
    return Buffer.from('denied');
  }
  assert.ok(response[0] === COMPLETE || response[0] === INCOMPLETE);
  const rows = response.readUInt8(2);
  assert.equal(response.length, HEADER + rows * ROW);
  const parts = [response[0] === COMPLETE ? 'complete' : 'incomplete', String(response[1])];
  for (let start = HEADER; start < response.length; start += ROW) {
    const row = response.subarray(start, start + ROW);
    assert.equal(row[ROW - 1], APPLIED);
    parts.push(
      String(row.readUInt32LE(RECEIPT)), 'applied', row.toString('hex', 144, RECEIPT),
      row.toString('hex', 0, 32), String(row.readBigUInt64LE(32)), row.toString('hex', 48, 80),
      row.toString('hex', 0, RECEIPT),
    );
  }
  return Buffer.from(parts.join(':'));
}

function wasmClient(path: string) {
  const instance = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(path)));
  const { reset, push, get, request, response } = instance.exports;
  assert.ok(typeof reset === 'function' && typeof push === 'function' && typeof get === 'function');
  assert.ok(typeof request === 'function' && typeof response === 'function');
  const exchange = (data: Buffer, limit?: number): Buffer => {
    reset();
    for (const byte of data) push(byte);
    const size = limit === undefined ? response() : request(limit);
    return Buffer.from(Array.from({ length: size }, (_, index) => get(index)));
  }
  return { query: exchange, summary: exchange };
}

const [, , encoded, count, wasm] = process.argv;
assert.ok(encoded && count);
const client = wasm ? wasmClient(wasm) : { query, summary };
const queryFrame = client.query(Buffer.from(encoded, 'hex'), Number(count));
assert.equal(queryFrame.length, 1 + SCOPE + 1 + 2);
writeFileSync(1, queryFrame);
writeFileSync(1, client.summary(readFileSync(0)));
