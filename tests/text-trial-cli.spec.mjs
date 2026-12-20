// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { digest, save } from '../contracts/jedit/portability-trial/files.mjs';

const cli = fileURLToPath(new URL('../contracts/jedit/portability-trial/trial.mjs', import.meta.url));
const refusal = `import { writeFileSync } from 'node:fs';
const { TRIAL_EVIDENCE_DIR } = process.env;
writeFileSync(TRIAL_EVIDENCE_DIR + '/step', 'no support');
console.log(JSON.stringify({ steps: [{ public: { tag: 'Unsupported' }, evidence: 'step', cost: 0 }] }));`;

function setup() {
  const base = mkdtempSync(join(tmpdir(), 'trial-protocol-'));
  const journal = join(base, 'journal');
  const echo = join(base, 'echo');
  const portable = join(base, 'portable');
  for (const path of [journal, join(journal, 'src'), echo, portable]) mkdirSync(path);
  save(join(journal, 'package.json'), { type: 'module' });
  writeFileSync(join(journal, 'src/cli.mjs'), refusal);
  writeFileSync(join(echo, 'run.mjs'), refusal);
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

test.skip('pin, run and replay name the first divergent step and preserve raw evidence', () => {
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

test.skip('a changed release, target or recipe prevents selection before the first request', () => {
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
