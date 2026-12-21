// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { digest, readJson, save } from '../contracts/jedit/portability-trial/files.mjs';

const cli = fileURLToPath(new URL('../contracts/jedit/portability-trial/trial.mjs', import.meta.url));
const refusal = `import { writeFileSync } from 'node:fs';
const { TRIAL_EVIDENCE_DIR } = process.env;
writeFileSync(TRIAL_EVIDENCE_DIR + '/step', 'no support');
console.log(JSON.stringify({ steps: [{ public: { tag: 'Unsupported' }, evidence: 'step', cost: 0 }] }));`;

function setup(driver = refusal) {
  const base = mkdtempSync(join(tmpdir(), 'trial-protocol-'));
  const journal = join(base, 'journal');
  const echo = join(base, 'echo');
  const portable = join(base, 'portable');
  for (const path of [journal, join(journal, 'src'), echo, portable]) mkdirSync(path);
  save(join(journal, 'package.json'), { type: 'module' });
  writeFileSync(join(journal, 'src/cli.mjs'), driver);
  writeFileSync(join(echo, 'run.mjs'), driver);
  const recipe = '{"test":"opaque"}';
  writeFileSync(join(portable, 'operation.json'), recipe);
  const body = { profile: 'jedit.text.trial/1', artifacts: { 'operation.json': digest(recipe) } };
  const pin = digest(JSON.stringify(body));
  save(join(portable, 'portable.lock.json'), { ...body, digest: pin });
  const output = join(base, 'out');
  const env = { TRIAL_JOURNAL: journal, TRIAL_ECHO: echo, TRIAL_PORTABLE: portable, TRIAL_PORTABLE_DIGEST: pin };
  const call = (cmd, ...args) => spawnSync(process.execPath, [cli, cmd, output, ...args], { env, encoding: 'utf8' });
  return { call, output, journal, portable };
}

test('pin, run and replay name the first divergent step and preserve raw evidence', () => {
  const { call, output } = setup();
  const selection = call('pin');
  assert.equal(selection.status, 0, selection.stderr);
  const { pin } = JSON.parse(selection.stdout);
  const result = call('run', pin, 'shortening');
  assert.equal(result.status, 1, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.shortest.name, 'shortening');
  assert.equal(report.shortest.count, 1);
  assert.equal(report.status, 'open');
  const args = [report.archive, 'shortening', '1'];
  const replay = call('replay', ...args);
  assert.equal(replay.status, 1, replay.stderr);
  assert.equal(JSON.parse(replay.stdout).first, 0);
  writeFileSync(join(output, 'shortening/echo/step'), 'tampered');
  assert.equal(call('replay', ...args).status, 2);
});

test('a changed release, target or recipe prevents selection before the first request', () => {
  for (const alteration of ['target', 'recipe', 'pin']) {
    const { call, journal, portable } = setup();
    const { pin } = JSON.parse(call('pin').stdout);
    if (alteration === 'target') writeFileSync(join(journal, 'src/cli.mjs'), '// changed');
    if (alteration === 'recipe') writeFileSync(join(portable, 'operation.json'), '{}');
    const result = call('run', alteration === 'pin' ? digest('unrelated') : pin, 'shortening');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /lock|support|digest/i);
  }
});

function atLimit(bytes) {
  return `import { writeFileSync } from 'node:fs';
const rows = [{ tag: 'Imported', revision: 'r', decision: 'open' }, { tag: 'SplitScalar', decision: 'deny' }];
const steps = rows.map((view, index) => {
  const row = { public: view, evidence: String(index), cost: 0 };
  view.decision += 'x'.repeat(${bytes} - Buffer.byteLength(JSON.stringify(row)));
  writeFileSync(process.env.TRIAL_EVIDENCE_DIR + '/' + index, JSON.stringify(row));
  return row;
});
console.log(JSON.stringify({ steps }));`;
}

test('the output ceiling admits two full rows plus all framing bytes and rejects one byte more', () => {
  const fits = setup(atLimit(4096));
  const result = fits.call('run', JSON.parse(fits.call('pin').stdout).pin, 'split-start');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).shortest, null);
  const over = setup(atLimit(4097));
  assert.equal(over.call('run', JSON.parse(over.call('pin').stdout).pin, 'split-start').status, 2);
});

test('selection rejects unpinned files in the retained executable closure', () => {
  const { call, output } = setup();
  const { pin } = JSON.parse(call('pin').stdout);
  writeFileSync(join(output, 'support/journal/src/unselected.mjs'), 'export const extra = true;');
  const result = call('run', pin, 'shortening');
  assert.equal(result.status, 2);
});

test('a duplicate public field cannot mask an unauthorized cursor, even with an escaped name', () => {
  for (const key of ['public', 'publ\\u0069c']) {
    const hidden = '{"steps":[{"public":{"tag":"Unsupported","cursor":"leak"},"' + key
      + '":{"tag":"Unsupported"},"evidence":"step","cost":0}]}';
    const driver = refusal.slice(0, refusal.indexOf('console.log')) + 'console.log(' + JSON.stringify(hidden) + ');';
    const { call } = setup(driver);
    const result = call('run', JSON.parse(call('pin').stdout).pin, 'unrecognized-profile');
    assert.equal(result.status, 2);
  }
});

test('one diagnostic byte leaves the full two-row stdout budget available', () => {
  const { call } = setup("process.stderr.write('!');\n" + atLimit(4096));
  const { pin } = JSON.parse(call('pin').stdout);
  const result = call('run', pin, 'split-start');
  assert.equal(result.status, 1, result.stderr);
  assert.equal(JSON.parse(result.stdout).shortest, null);
});

for (const field of ['files', 'extra']) {
  test('pin rejects a portable lock with an unsigned ' + field + ' field', () => {
    const { call, portable } = setup();
    const path = join(portable, 'portable.lock.json');
    const lock = readJson(path);
    writeFileSync(path, JSON.stringify({ ...lock, [field]: {} }));
    const result = call('pin');
    assert.equal(result.status, 2);
    assert.match(result.stderr, /portable lock/);
  });
}
