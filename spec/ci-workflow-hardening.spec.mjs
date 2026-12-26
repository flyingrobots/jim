import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const WORKFLOW = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const USES = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm;
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^\s+#\s+v\d+\.\d+\.\d+\s*$/;

// #533: every external action is pinned to a commit, with its release in a comment.
test('every CI action is pinned to an immutable commit', () => {
  const uses = [...WORKFLOW.matchAll(USES)];
  assert.ok(uses.length > 0);
  for (const [, action, comment] of uses) {
    assert.match(action, PINNED, action);
    assert.match(comment, VERSION_COMMENT, `${action} names its release`);
  }
});

// #533: the token gets read-only contents access, and no job widens it.
test('the CI token is limited to reading repository contents', () => {
  assert.match(WORKFLOW, /^permissions:\n {2}contents: read\n/m);
  assert.doesNotMatch(WORKFLOW, /^\s+permissions:/m);
  assert.doesNotMatch(WORKFLOW, /:\s*write\s*$/m);
});

// #533: no later step needs git credentials, so no checkout leaves them behind.
test('every checkout drops its credentials', () => {
  const checkouts = WORKFLOW.split(/\n(?=\s+-\s)/).filter((step) => /uses:\s*actions\/checkout@/.test(step));
  assert.ok(checkouts.length > 0);
  for (const step of checkouts) assert.match(step, /persist-credentials:\s*false/, step);
});
