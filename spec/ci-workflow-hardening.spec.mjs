import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { DISGUISED_JOB_GRANTS, grantFaults, withJobGrant } from './workflow-grant-helpers.mjs';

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
  assert.deepEqual(grantFaults(WORKFLOW), []);
});

// #533: no later step needs git credentials, so no checkout leaves them behind.
test('every checkout drops its credentials', () => {
  const checkouts = WORKFLOW.split(/\n(?=\s+-\s)/).filter((step) => /uses:\s*actions\/checkout@/.test(step));
  assert.ok(checkouts.length > 0);
  for (const step of checkouts) assert.match(step, /persist-credentials:\s*false/, step);
});

// #666: YAML can spell a grant so that the plain words never appear in the file.
test('a disguised write grant or permissions key in any CI job is refused', () => {
  assert.notEqual(withJobGrant(WORKFLOW, ''), WORKFLOW);
  const missed = DISGUISED_JOB_GRANTS.filter((grant) => grantFaults(withJobGrant(WORKFLOW, grant)).length === 0);
  assert.deepEqual(missed, []);
});

test('a write grant added to the top-level CI token is refused in any spelling', () => {
  const grants = ['actions: write', 'actions: write # x', 'actions: "write"', 'actions: "\\x77rite"', 'actions: "wri\\\n    te"'];
  const missed = grants.filter((grant) => {
    const text = WORKFLOW.replace(/^ {2}contents: read\n/m, (line) => `${line}  ${grant}\n`);
    assert.notEqual(text, WORKFLOW);
    return grantFaults(text).length === 0;
  });
  assert.deepEqual(missed, []);
});
