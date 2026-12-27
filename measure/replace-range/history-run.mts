import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { Refusal, replay, type Edit } from './history.mts';

const anchor = 'f120200f1c413972203da4304fa94a45eb467a2a';
const git = (...args: string[]) => execFileSync('git', args);
const newline = 10;

function span(blob: Buffer, line: string, size = '1') {
  const starts = [0];
  blob.forEach((byte, index) => {
    if (byte === newline) starts.push(index + 1);
  });
  const count = Number(size);
  const index = Number(line) - Number(count > 0);
  return { start: starts[index] ?? blob.length, end: starts[index + count] ?? blob.length };
}

function changes(path: string, revisions: string[]) {
  const first = revisions.shift();
  assert.ok(first);
  const initial = git('cat-file', 'blob', first + ':' + path);
  let previous = first;
  let text = initial;
  const edits: Edit[] = [];
  for (const revision of revisions) {
    const next = git('cat-file', 'blob', revision + ':' + path);
    const patch = git('diff', '--no-ext-diff', '--no-textconv', '--no-color', '--diff-algorithm=myers',
      '--no-indent-heuristic', '-U0', previous, revision, '--', path).toString();
    const hunks = patch.matchAll(/^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/gm);
    const before = text;
    // Descending offsets keep each old range valid until its turn.
    for (const [, oldLine, removed, newLine, added] of Array.from(hunks).reverse()) {
      assert.ok(oldLine && newLine);
      const range = span(before, oldLine, removed);
      const target = span(next, newLine, added);
      const replacement = next.subarray(target.start, target.end);
      edits.push({ ...range, replacement });
      text = Buffer.concat([text.subarray(0, range.start), replacement, text.subarray(range.end)]);
    }
    assert.ok(text.equals(next), 'diff replay mismatch at ' + revision);
    previous = revision;
  }
  return { initial, edits };
}

function history(path: string, count: number) {
  const revisions = git('log', '--first-parent', '--format=%H', '-n', String(count), anchor, '--', path)
    .toString().trim().split('\n').reverse();
  assert.equal(revisions.length, count, 'full history required');
  return revisions;
}

function report(path: string, revisions: string[]) {
  const { initial, edits } = changes(path, revisions);
  const { samples } = replay(initial, edits);
  assert.ok(samples.length);
  const peak = (key: keyof typeof samples[number]) => Math.max(...samples.map(row => row[key]));
  const min = Math.min(...samples.map(row => row.min));
  return [path, samples.length, peak('bytes'), peak('nodes'), peak('edges'), peak('occurrences'),
    peak('leaves'), min, edits.length - samples.length].join(',');
}

const host = 'src/adapters/jim-host-process.ts';
const quality = 'scripts/quality-gate.mjs';
const revisions = history(quality, 7);
const firstTransition = revisions.slice(0, 2);
const results = [report(host, history(host, 5)), report(quality, revisions.slice(1))];
try {
  report(quality, firstTransition);
  assert.fail("the oversized insertion was accepted");
} catch (error) {
  if (!(error instanceof Refusal)) throw error;
  assert.match(error.message, /^edit 0: ResourceLimitExceeded at envelope: 4558 inserted bytes/);
  results.push(quality + ' ' + revisions[0] + ' -> ' + revisions[1] + ' refused ' + error.message);
}
console.log('path,edits,maxBytes,maxNodes,maxEdges,maxOccurrences,maxLeaves,minLeafBytes,refusals');
for (const result of results) console.log(result);
