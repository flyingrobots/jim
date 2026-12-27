import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const gate = path.resolve('scripts/quality-gate.mjs');
const limit = 500;
const reviewed = 'tests/reviewed.mjs';
const reviewedLimit = limit + 1;
const files = ['src/source.ts', 'spec/example.mjs', 'tests/example.mjs'];

const exampleBaseline = { maxLines: { [reviewed]: reviewedLimit }, forbiddenTypeKeywords: {} };

function runGate(context, fixtures, baseline = exampleBaseline) {
  const cwd = mkdtempSync(path.join(tmpdir(), 'jim-lines-'));
  context.after(() => rmSync(cwd, { recursive: true, force: true }));
  writeFileSync(path.join(cwd, 'quality-baseline.json'), JSON.stringify(baseline));
  for (const [file, text] of fixtures) {
    mkdirSync(path.join(cwd, path.dirname(file)), { recursive: true });
    writeFileSync(path.join(cwd, file), text);
  }
  const result = spawnSync(process.execPath, [gate, '--json'], { cwd, encoding: 'utf8' });
  assert.ifError(result.error);
  assert.equal(result.stderr, '');
  return { status: result.status, report: JSON.parse(result.stdout) };
}

test('each reviewed file rejects one more physical line', (context) => {
  const baseline = JSON.parse(readFileSync('quality-baseline.json', 'utf8'));
  const paths = Object.keys(baseline.maxLines).sort();
  if (paths.length === 0) return;
  const fixtures = paths.map((file) => {
    const body = readFileSync(file, 'utf8');
    return [file, body + (body.endsWith('\n') ? '\n' : '\n\n')];
  });
  const { status, report } = runGate(context, fixtures, baseline);
  const rejected = report.regressions.filter(({ rule }) => rule === 'max-lines');
  assert.deepEqual(rejected.map(({ file }) => file).sort(), paths, JSON.stringify({ status, report }));
  assert.equal(status, 1);
});

for (const [name, eol] of [['LF', '\n'], ['CRLF', '\r\n'], ['CR', '\r'], ['LS', '\u2028'], ['PS', '\u2029']]) {
  const body = Array(limit).fill('// line').join(eol);
  const blank = body + eol + eol;
  for (const suffix of ['', eol]) {
    test(`${name} at the limit with terminal break = ${Boolean(suffix)}`, (context) => {
      const { status, report } = runGate(context, files.map((file) => [file, body + suffix]));
      assert.deepEqual(report.regressions, []);
      assert.equal(report.fileCount, files.length);
      assert.equal(status, 0);
    });
  }

  test(`${name} counts a blank last line and respects a reviewed exception`, (context) => {
    const fixtures = [...files, reviewed].map((file) => [file, blank]);
    const { status, report } = runGate(context, fixtures);
    const expected = files.map((file) => ({ file, rule: 'max-lines', actual: limit + 1, allowed: limit }));
    assert.deepEqual(report.regressions, expected);
    assert.deepEqual(report.debt, [{ file: reviewed, rule: 'max-lines', actual: reviewedLimit, allowed: reviewedLimit }]);
    assert.equal(status, 1);
  });
}
