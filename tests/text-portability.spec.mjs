// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compare, singleWinner } from '../contracts/jedit/portability-trial/compare.mjs';
import { corpus, evidenceDigests, request } from '../contracts/jedit/portability-trial/files.mjs';

const scenario = 'shortening';
const limits = { work: 4096 };
const expected = [
  { tag: 'Imported', revision: 'one', decision: 'start' },
  { tag: 'Applied', revision: 'two', decision: 'win' },
  { tag: 'StaleRevision', decision: 'lose' },
  { tag: 'Complete', revision: 'two', hex: '61' },
];

function sample(prefix) {
  const steps = expected.map((fields, index) => {
    const view = { ...fields };
    for (const key of ['revision', 'decision']) {
      if (key in view) view[key] = prefix + view[key];
    }
    return { public: view, cost: index, evidence: index + '.json' };
  });
  return { steps };
}

function controls(mutate, index) {
  const echo = sample('e');
  const journal = sample('j');
  mutate(echo.steps, journal.steps);
  const report = compare(expected, { echo, journal }, limits);
  assert.equal(report.first, index);
  assert.equal(report.echo, index);
  return report;
}

test.skip('opaque identities map per kind across named targets', () => {
  const report = compare(expected, { echo: sample('e'), journal: sample('j') }, limits);
  assert.deepEqual(report, { first: null, echo: null, journal: null, peer: null });
});

test.skip('two revisions cannot collapse to one', () => {
  controls(rows => { rows[1].public.revision = rows[0].public.revision; }, 1);
});

test.skip('a cursor on a refusal leaks a field even when the tag agrees', () => {
  controls(rows => { rows[2].public.cursor = 'hidden'; }, 2);
});

test.skip('a duplicate effect is observable even with the same final bytes', () => {
  controls(rows => { rows.splice(2, 0, rows[1]); }, 2);
});

test.skip('agreement on the wrong refusal fails both targets independently', () => {
  const report = controls((left, right) => {
    for (const rows of [left, right]) rows[2].public.tag = 'InvalidRange';
  }, 2);
  assert.equal(report.journal, 2);
  assert.equal(report.peer, null);
});

test.skip('physical work is bounded per target and never equated across targets', () => {
  const echo = sample('e');
  echo.steps[0].cost = limits.work;
  assert.equal(compare(expected, { echo, journal: sample('j') }, limits).first, null);
  for (const invalid of [limits.work + 1, -1, 0.5, null]) {
    controls(rows => { rows[0].cost = invalid; }, 0);
  }
});

test.skip('missing evidence, broken links, extra fields and missing or excess rows fail closed', () => {
  controls(rows => { rows[1].evidence = ''; }, 1);
  controls(rows => { rows[1].public.decision = rows[0].public.decision; }, 1);
  controls(rows => { rows[3].public.revision = 'unrelated'; }, 3);
  controls(rows => { rows[3].hidden = true; }, 3);
  controls(rows => { rows[1].public.revision = 4; }, 1);
  controls(rows => { rows[1].public = null; }, 1);
  controls(rows => { rows.length = 1; }, 1);
  controls(rows => { rows.push(rows[3]); }, 4);
  const echo = { ...sample('e'), extra: true };
  assert.equal(compare(expected, { echo, journal: sample('j') }, limits).echo, 0);
});

test.skip('unsupported inside a required trace records the first omission and peer divergence', () => {
  const report = controls(rows => {
    rows[1].public = { tag: 'Unsupported' };
    rows.length = 2;
  }, 1);
  assert.equal(report.journal, null);
  assert.equal(report.peer, 1);
});

test.skip('disconnected final wins cannot certify a single winner even after convergence', () => {
  assert.equal(singleWinner(['Applied', 'Applied']), false);
  assert.equal(singleWinner(['Applied', 'Pending']), false);
  assert.equal(singleWinner(['StaleRevision', 'Applied']), true);
});

test.skip('selection probes use the locked corpus and never send expectations to providers', () => {
  const data = corpus();
  const input = request(data, scenario, 3);
  assert.deepEqual(Object.keys(input).sort(), ['limits', 'profile', 'steps']);
  assert.equal(input.steps.length, 3);
  assert.equal(input.steps[2].basis, 0);
  assert.equal(request(data, 'work-overflow').limits.work, 4097);
  assert.equal(request(data, 'unrecognized-profile').profile, 'jedit.text.trial/2');
  assert.equal(data.manifest.limits.work, 4096);
  for (const [name, steps] of Object.entries(data.schedules)) {
    assert.equal(data.answers[name].length, steps.length);
    for (const [i, row] of steps.entries()) {
      assert.ok(!('tag' in row));
      for (const [field, link] of [['basis', 'revision'], ['cursor', 'cursor']]) {
        if (field in row) assert.ok(row[field] < i && data.answers[name][row[field]][link]);
      }
    }
  }
});

test.skip('raw evidence must exist and stay inside its scenario', () => {
  const root = mkdtempSync(join(tmpdir(), 'trial-evidence-'));
  const trace = sample('e');
  assert.throws(() => evidenceDigests(root, trace));
  for (const row of trace.steps) writeFileSync(join(root, row.evidence), 'observed');
  assert.equal(Object.keys(evidenceDigests(root, trace)).length, trace.steps.length);
  symlinkSync(join(root, '0.json'), join(root, 'link'));
  for (const ref of ['../0.json', '/etc/hosts', 'link', '.']) {
    trace.steps[0].evidence = ref;
    assert.throws(() => evidenceDigests(root, trace));
  }
});

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verifyClosure, digest } from '../contracts/jedit/portability-trial/files.mjs';

test.skip('offline verification rejects a mutated pin, a changed artifact and missing support', () => {
  const root = mkdtempSync(join(tmpdir(), 'trial-lock-'));
  const path = join(root, 'law');
  writeFileSync(path, 'guard');
  const files = { law: digest('guard') };
  const pin = digest(JSON.stringify(files));
  verifyClosure(root, files, pin);
  assert.throws(() => verifyClosure(root, files, digest('other')));
  assert.throws(() => verifyClosure(root, { ...files, absent: files.law }, pin));
  writeFileSync(path, 'changed');
  assert.throws(() => verifyClosure(root, files, pin));
  writeFileSync(path, 'guard');
  verifyClosure(root, files, pin);
});

test.skip('CLI returns a bounded request without an answer key', () => {
  const path = fileURLToPath(new URL('../contracts/jedit/portability-trial/trial.mjs', import.meta.url));
  const run = (name, count) => spawnSync(process.execPath, [path, 'input', name, count], { encoding: 'utf8' });
  const result = run(scenario, '2');
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), request(corpus(), scenario, 2));
  for (const bad of ['0', '-1', 'NaN', '1.5', '6']) assert.notEqual(run(scenario, bad).status, 0);
  assert.notEqual(run('../elsewhere', '2').status, 0);
});
