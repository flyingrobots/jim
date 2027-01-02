import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { HistoryObservation } from '../scripts/jim-metrics/history-observation.ts';

const modules = ['entry', 'records', 'source', 'capture'];
const cli = `
import { closeSync, constants, openSync, readSync } from 'node:fs';
import { spawn } from 'node:child_process';
const fd = openSync(process.argv[2], constants.O_RDONLY | constants.O_NONBLOCK);
const bytes = Buffer.alloc(4097);
const size = readSync(fd, bytes);
if (process.env.TEST_MODE === 'duplicate-read') readSync(fd, bytes);
closeSync(fd);
const child = spawn(process.env.JIM_METRICS_HOST, ['--jim'], { stdio: ['pipe','pipe','ignore'] });
const chunks = child.stdout[Symbol.asyncIterator]();
async function exchange(request) {
  child.stdin.write(JSON.stringify(request) + '\\n');
  let line = '';
  while (!line.endsWith('\\n')) line += (await chunks.next()).value.toString();
  return JSON.parse(line);
}
const open = await exchange({ requestId: 1, kind: 'open', initialText: bytes.toString('utf8', 0, size) });
const basis = process.env.TEST_MODE === 'stale' ? 'c'.repeat(64) : open.basis;
const result = await exchange({ requestId: 2, kind: 'key', sequence: open.sequence + 1, basis, key: '~', modifiers: 0, composing: false });
child.stdin.end();
process.stdout.write(result.kind + '/' + child.pid);
`;
const host = `
import { createInterface } from 'node:readline';
for await (const line of createInterface({ input: process.stdin })) {
  const req = JSON.parse(line);
  const prior = 'a'.repeat(64), head = 'b'.repeat(64), mark = 'c'.repeat(64);
  const reopened = process.env.TEST_MODE === 'reopen';
  const opened = req.requestId === 1;
  const order = (reopened ? 10 : 0) + (opened ? 0 : 1);
  const evidence = { order, reading: head, release: mark, observation: mark, receipt: mark, attempt: mark,
    edit: { priorHead: opened ? mark : prior, head: opened ? prior : head, start: 0, priorEnd: 1, resultEnd: 1 } };
  const reply = { requestId: req.requestId, kind: 'projection', text: opened ? 'aA' : 'AA', register: opened ? '' : 'a',
    pending: '', cursor: 0, mode: 'normal', basis: opened ? prior : head, sequence: order, evidence: order === 0 ? null : evidence };
  const refusal = { requestId: req.requestId, kind: 'obstructed', code: 'fixture', message: 'Jim refused the request' };
  const wire = JSON.stringify(!opened && process.env.TEST_MODE === 'refused' ? refusal : reply);
  process.stdout.write(wire.slice(0, 32));
  setImmediate(() => process.stdout.write(wire.slice(32) + '\\n'));
}
`;

function fixture(root: string, mode: string) {
  const metrics = join(root, 'scripts/jim-metrics');
  const records = join(root, 'private');
  const binary = join(root, 'host.mjs');
  const source = join(root, 'source');
  for (const dir of [metrics, join(root, 'dist'), join(root, 'src/adapters'), records]) mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of modules) {
    const file = 'history-observer-' + name + '.ts';
    copyFileSync(resolve('scripts/jim-metrics', file), join(metrics, file));
  }
  copyFileSync(resolve('src/adapters/jim-wire.ts'), join(root, 'src/adapters/jim-wire.ts'));
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'));
  writeFileSync(join(root, 'package.json'), '{"type":"module"}');
  writeFileSync(binary, '#!' + process.execPath + '\n' + host, { mode: 0o700 });
  writeFileSync(join(root, 'dist/main.js'), cli);
  writeFileSync(source, mode === 'wrong-source' ? 'ab' : 'aA');
  const observation = new HistoryObservation(records, String(process.hrtime.bigint()));
  const child = spawnSync(process.execPath, [join(metrics, 'history-observer-entry.ts'), source], {
    cwd: root, env: { ...observation.environment(), JIM_METRICS_HOST: binary, TEST_MODE: mode }, encoding: 'utf8', timeout: 5000,
  });
  assert.equal(child.status, 0, child.stderr);
  const [output, pid] = child.stdout.split('/');
  return { observation, output, nativePid: Number(pid), records };
}

for (const mode of ['projection', 'reopen', 'refused', 'stale', 'wrong-source', 'duplicate-read']) {
  test('staged observer preserves CLI pipe consumption and checks ' + mode, t => {
    const root = mkdtempSync(join(realpathSync(tmpdir()), 'jim-observer-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const { observation, output, nativePid, records } = fixture(root, mode);
    assert.equal(output, mode === 'refused' ? 'obstructed' : 'projection');
    if (['stale', 'wrong-source', 'duplicate-read'].includes(mode)) {
      assert.throws(() => observation.next(), /observation/u);
      assert.throws(() => observation.finish(), /observation/u);
      return;
    }
    const source = observation.verification();
    assert.ok(source && source.beginNs >= 0 && source.endNs > source.beginNs && source.readBytes === 2);
    assert.equal(observation.sourceDigest(), 'af1c08098cf119bb4981729721714a4b9948dbcb6b5fff21cb0f45f06ad1f7ea');
    const open = observation.next();
    assert.equal(open.requestBasis, null);
    assert.equal(open.writer, nativePid);
    assert.throws(() => observation.finish(), /observation/u);
    const key = observation.next();
    assert.equal(key.writer, open.writer);
    assert.equal(key.requestBasis, 'a'.repeat(64));
    const expectedOrder = mode === 'reopen' ? 11 : 1;
    assert.equal(key.requestSequence, expectedOrder);
    assert.equal(key.reply.kind, output);
    if (key.reply.kind === 'projection') {
      assert.equal(key.reply.text, 'AA');
      assert.equal(key.reply.register, 'a');
      assert.equal(key.reply.evidence?.order, expectedOrder);
      assert.equal(key.reply.edit?.priorHead, key.requestBasis);
    }
    for (const file of ['source', 'exchange-1', 'exchange-2']) {
      assert.doesNotMatch(readFileSync(join(records, file), 'utf8'), /"(aA|AA|a|A)"/);
    }
    observation.finish();
    assert.throws(() => observation.next(), /observation/u);
  });
}
