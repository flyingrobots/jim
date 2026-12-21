import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

// Owner decision, 2026-12-07 (#617): only the Pages deploy job may hold
// `pages: write` and `id-token: write`. Everything else stays as #533 set it.
const WORKFLOW_DIR = new URL('../.github/workflows/', import.meta.url);
const PAGES_FILE = 'pages.yml';
// Decided by the coordinator under owner delegation, 2026-12-07 (jim-editor#665, option A): one
// more allowlist entry, exactly as narrow as the Pages one. Only the `record` job of the Changelog
// Ledger workflow may hold `contents: write`, to add entries to the `changelog-ledger` branch.
const LEDGER_FILE = 'changelog-ledger.yml';
const LEDGER_JOB = 'record';
const LEDGER_BRANCH = 'changelog-ledger';
const read = (name) => readFileSync(new URL(name, WORKFLOW_DIR), 'utf8');
const USES = /^\s*(?:-\s+)?uses:\s*(\S+)(.*)$/gm;
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/;
const VERSION_COMMENT = /^\s+#\s+v\d+\.\d+\.\d+\s*$/;

function jobs(text) {
  const body = text.split(/^jobs:\n/m)[1] ?? '';
  return body.split(/\n(?=  \S[^\n]*:\n)/).filter((chunk) => /^\s{2}\S/.test(chunk));
}

test('every workflow action is pinned to a commit with its release', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const uses = [...read(file).matchAll(USES)];
    for (const [, action, comment] of uses) {
      assert.match(action, PINNED, `${file}: ${action}`);
      assert.match(comment, VERSION_COMMENT, `${file}: ${action} names its release`);
    }
  }
});

// The top-level permissions block must be exactly `contents: read`: nothing may follow it
// before the next top-level key, so no job inherits an extra grant.
const TOP_LEVEL_PERMISSIONS = /^permissions:\n {2}contents: read\n(?= *\n|\S)/m;
const beforeJobs = (text) => text.split(/^jobs:\n/m)[0];

test('every workflow keeps exactly the read-only token at the top level', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const text = read(file);
    assert.match(text, TOP_LEVEL_PERMISSIONS, file);
    assert.doesNotMatch(beforeJobs(text), /:\s*write\s*$/m, `${file} has a write grant outside any job`);
  }
});

test('every checkout in every workflow drops its credentials', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const steps = read(file).split(/\n(?=\s+-\s)/).filter((s) => /uses:\s*actions\/checkout@/.test(s));
    for (const step of steps) assert.match(step, /persist-credentials:\s*false/, file);
  }
});

const ALLOWLIST = Object.freeze([PAGES_FILE, LEDGER_FILE]);

// Returns what a workflow file may not contain: job-level permissions or write grants, unless the
// file is on the allowlist (those get their own per-job tests below).
function refusedGrants(file, text) {
  if (ALLOWLIST.includes(file)) return [];
  // Any spelling of a write grant: a trailing comment, quotes, `write-all` or a one-line map count.
  return [/^[ \t]+permissions:/m, /\bwrite(?:-all)?\b/i].filter((pattern) => pattern.test(text)).map(String);
}

test('every workflow except Pages and the changelog ledger has no job-level permissions and no write grants', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    assert.deepEqual(refusedGrants(file, read(file)), [], file);
  }
});

test('the allowlist is exactly Pages and the changelog ledger', () => {
  assert.deepEqual([...ALLOWLIST], ['pages.yml', 'changelog-ledger.yml']);
});

test('a write grant or job-level permissions in any other workflow, job or grant is refused', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    if (ALLOWLIST.includes(file)) continue;
    const text = read(file);
    const withJobGrant = text.replace(/^jobs:\n/m, 'jobs:\n  extra:\n    permissions:\n      contents: write\n');
    assert.notEqual(withJobGrant, text, file);
    assert.ok(refusedGrants(file, withJobGrant).length > 0, `${file}: a job-level write grant`);
  }
  const ledger = read(LEDGER_FILE);
  const jobGrants = (text) => [...text.matchAll(/^\s+([\w-]+):\s*write\s*$/gm)].map((m) => m[1]).sort();
  assert.deepEqual(jobGrants(ledger), ['contents']);
  // The ledger's own allowance is one job and one grant: another job, or another grant, is outside it.
  assert.equal(jobs(ledger).length, 1);
  assert.notDeepEqual(jobGrants(ledger.replace('contents: write\n', 'contents: write\n      pull-requests: write\n')), ['contents']);
  assert.notEqual(jobs(`${ledger}  second:\n    permissions:\n      contents: write\n`).length, 1);
  const widenedPages = read(PAGES_FILE).replace(/^jobs:\n/m, 'jobs:\n  extra:\n    permissions:\n      contents: write\n');
  assert.notEqual(jobs(widenedPages).length, 2);
});

const wordCount = (text, word) => (text.match(new RegExp(`\\b${word}\\b`, 'gi')) ?? []).length;
const jobKeys = (text) => [...(text.split(/^jobs:\n/m)[1] ?? '').matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]);

// An allowlisted file is compared by its text, not by one spelling of a grant: it has exactly the
// permissions blocks and exactly the write tokens its allowance names, however they are written.
test('an allowlisted workflow holds exactly its named permissions and write tokens, in any spelling', () => {
  const ledger = read(LEDGER_FILE);
  assert.equal(wordCount(ledger, 'permissions'), 2);
  assert.equal(wordCount(ledger, 'write'), 1);
  assert.equal(wordCount(ledger, 'write-all'), 0);
  assert.deepEqual(jobKeys(ledger), [LEDGER_JOB]);
  const pages = read(PAGES_FILE);
  assert.equal(wordCount(pages, 'permissions'), 2);
  assert.equal(wordCount(pages, 'write'), 2);
  assert.equal(wordCount(pages, 'write-all'), 0);
  assert.deepEqual(jobKeys(pages).sort(), ['build', 'deploy']);
  const widenings = [
    ledger.replace('contents: write\n', 'contents: write\n      actions: write # x\n'),
    ledger.replace('contents: write\n', 'contents: write\n      actions: "write"\n'),
    `${ledger}  other: { permissions: write-all, runs-on: ubuntu-latest }\n`,
  ];
  for (const widened of widenings) {
    assert.notEqual(widened, ledger);
    const sameShape = wordCount(widened, 'permissions') === 2 && wordCount(widened, 'write') === 1
      && wordCount(widened, 'write-all') === 0 && jobKeys(widened).join() === LEDGER_JOB;
    assert.equal(sameShape, false);
  }
});

test('in the changelog ledger workflow only the record job widens the token, only to contents write', () => {
  const text = read(LEDGER_FILE);
  const all = jobs(text);
  assert.equal(all.length, 1);
  const [job] = all;
  assert.equal(job.match(/^\s{2}(\S+):/)[1], LEDGER_JOB);
  assert.match(job, /permissions:\n {6}contents: write\n/);
  assert.deepEqual([...job.matchAll(/^\s+([\w-]+):\s*write\s*$/gm)].map((m) => m[1]), ['contents']);
  assert.match(job, /if: github\.event\.pull_request\.merged == true/);
  assert.doesNotMatch(beforeJobs(text), /:\s*write\s*$/m);
  // It is the default branch's code that runs: never the pull request's head.
  assert.match(text, /^ {2}pull_request_target:\n {4}types: \[closed\]$/m);
  assert.match(job, /ref: \$\{\{ github\.event\.repository\.default_branch \}\}/);
  assert.doesNotMatch(text, /pull_request\.head\.(?:sha|ref)/);
  for (const step of job.split(/\n(?=\s+-\s)/).filter((s) => /uses:\s*actions\/checkout@/.test(s))) {
    assert.match(step, /persist-credentials:\s*false/);
  }
});

test('the ledger store script writes only to the changelog-ledger branch', () => {
  const script = readFileSync(new URL('../scripts/ci/changelog-ledger-store.sh', import.meta.url), 'utf8');
  assert.match(script, new RegExp(`branch=${LEDGER_BRANCH}\\n`));
  assert.doesNotMatch(script, /heads\/main|branch=main|default_branch|refs\/heads\/\$\{?(?!branch)/);
  assert.equal([...script.matchAll(/--method (?:PUT|POST)/g)].length, 4);
});

test('in the Pages workflow only the deploy job widens the token, and only to Pages', () => {
  const all = jobs(read(PAGES_FILE));
  assert.equal(all.length, 2);
  for (const job of all) {
    const name = job.match(/^\s{2}(\S+):/)[1];
    if (name === 'deploy') {
      assert.match(job, /permissions:\n\s+pages: write\n\s+id-token: write\n/);
      const grants = [...job.matchAll(/^\s+([\w-]+):\s*write\s*$/gm)].map((m) => m[1]).sort();
      assert.deepEqual(grants, ['id-token', 'pages']);
      assert.doesNotMatch(job, /actions\/checkout@/, 'deploy never checks out code');
    } else {
      assert.doesNotMatch(job, /permissions:/, name);
      assert.doesNotMatch(job, /:\s*write\s*$/m, name);
    }
  }
});

test('the Pages workflow builds the site without cargo and publishes only dist/site', () => {
  const text = read(PAGES_FILE);
  assert.match(text, /npm ci --ignore-scripts/);
  assert.match(text, /npm run build:site/);
  assert.doesNotMatch(text, /cargo/);
  assert.match(text, /path: dist\/site/);
  assert.match(text, /branches: \[ main \]/);
  assert.match(text, /workflow_dispatch:/);
});

test('mutations that widen the top-level token are rejected by the same checks', () => {
  const good = read(PAGES_FILE);
  const widened = good.replace('permissions:\n  contents: read\n', 'permissions:\n  contents: read\n  pages: write\n  id-token: write\n');
  assert.notEqual(widened, good);
  assert.doesNotMatch(widened, TOP_LEVEL_PERMISSIONS);
  assert.match(beforeJobs(widened), /:\s*write\s*$/m);
  for (const grant of ['actions', 'statuses', 'contents']) {
    const text = good.replace('permissions:\n  contents: read\n', `permissions:\n  contents: read\n  ${grant}: write\n`);
    assert.match(beforeJobs(text), /:\s*write\s*$/m, grant);
    assert.doesNotMatch(text, TOP_LEVEL_PERMISSIONS, grant);
  }
});
