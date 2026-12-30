import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';
import { DISGUISED_JOB_GRANTS, disguisedSpellings, grantFaults, withJobGrant } from './workflow-grant-helpers.mjs';

// Owner decision, 2026-12-07 (#617): only the Pages deploy job may hold
// `pages: write` and `id-token: write`. Everything else stays as #533 set it.
const WORKFLOW_DIR = new URL('../.github/workflows/', import.meta.url);
const PAGES_FILE = 'pages.yml';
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

const TOP_LEVEL_PERMISSIONS_KEY = /^(?:\?[ \t]+)?(["']?)permissions\1[ \t]*(?::|$)/gim;
const DUPLICATE_KEY = 'not exactly one top-level permissions key';
const WRITE_ALL = 'write-all';

// Returns what is wrong with a workflow's top-level token. The key may be plain, quoted or explicit (`? permissions`);
// any spelling this pattern cannot count is itself a fault.
function topLevelTokenFaults(text) {
  const faults = [];
  if (!TOP_LEVEL_PERMISSIONS.test(text)) faults.push('not exactly contents: read');
  if ([...text.matchAll(TOP_LEVEL_PERMISSIONS_KEY)].length !== 1) faults.push(DUPLICATE_KEY);
  if (/\bwrite-all\b/i.test(text)) faults.push(WRITE_ALL);
  if (/:\s*write\s*$/m.test(beforeJobs(text))) faults.push('write grant outside any job');
  return [...faults, ...disguisedSpellings(text)];
}

test('every workflow keeps exactly the read-only token at the top level', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    assert.deepEqual(topLevelTokenFaults(read(file)), [], file);
  }
});

test('every checkout in every workflow drops its credentials', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const steps = read(file).split(/\n(?=\s+-\s)/).filter((s) => /uses:\s*actions\/checkout@/.test(s));
    for (const step of steps) assert.match(step, /persist-credentials:\s*false/, file);
  }
});

const ALLOWLIST = Object.freeze([PAGES_FILE]);

// Returns what a workflow file may not contain: job-level permissions or write grants, unless the
// file is on the allowlist (those get their own per-job tests below).
function refusedGrants(file, text) {
  return ALLOWLIST.includes(file) ? [] : grantFaults(text);
}

test('every workflow except Pages has no job-level permissions and no write grants', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    assert.deepEqual(refusedGrants(file, read(file)), [], file);
  }
});

test('the allowlist is exactly Pages', () => {
  assert.deepEqual([...ALLOWLIST], ['pages.yml']);
});

test('a write grant or job-level permissions in any other workflow, job or grant is refused', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    if (ALLOWLIST.includes(file)) continue;
    const text = read(file);
    const withJobGrant = text.replace(/^jobs:\n/m, 'jobs:\n  extra:\n    permissions:\n      contents: write\n');
    assert.notEqual(withJobGrant, text, file);
    assert.ok(refusedGrants(file, withJobGrant).length > 0, `${file}: a job-level write grant`);
  }
  const widenedPages = read(PAGES_FILE).replace(/^jobs:\n/m, 'jobs:\n  extra:\n    permissions:\n      contents: write\n');
  assert.notEqual(jobs(widenedPages).length, 2);
});

const wordCount = (text, word) => (text.match(new RegExp(`\\b${word}\\b`, 'gi')) ?? []).length;
const jobKeys = (text) => [...(text.split(/^jobs:\n/m)[1] ?? '').matchAll(/^ {2}([\w-]+):/gm)].map((m) => m[1]);

// An allowlisted file is compared by its text, not by one spelling of a grant: it has exactly the
// permissions blocks and exactly the write tokens its allowance names, however they are written.
test('an allowlisted workflow holds exactly its named permissions and write tokens, in any spelling', () => {
  const pages = read(PAGES_FILE);
  assert.equal(wordCount(pages, 'permissions'), 2);
  assert.equal(wordCount(pages, 'write'), 2);
  assert.equal(wordCount(pages, 'write-all'), 0);
  assert.deepEqual(jobKeys(pages).sort(), ['build', 'deploy']);
  const widenings = [
    pages.replace('pages: write\n', 'pages: write\n      actions: write # x\n'),
    pages.replace('pages: write\n', 'pages: write\n      actions: "write"\n'),
    `${pages}  other: { permissions: write-all, runs-on: ubuntu-latest }\n`,
  ];
  for (const widened of widenings) {
    assert.notEqual(widened, pages);
    const sameShape = wordCount(widened, 'permissions') === 2 && wordCount(widened, 'write') === 2
      && wordCount(widened, 'write-all') === 0 && jobKeys(widened).sort().join() === 'build,deploy';
    assert.equal(sameShape, false);
  }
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

test('a second top-level permissions key is rejected in every workflow, wherever it is placed', () => {
  const duplicates = [
    'permissions:\n  contents: read\n',
    'permissions: read-all\n',
    'permissions: write-all\n',
    'permissions: {}\n',
    'permissions:\n  contents: write\n',
    '"permissions": read-all\n',
    "'permissions' : read-all\n",
    '? permissions\n: read-all\n',
  ];
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const good = read(file);
    assert.deepEqual(topLevelTokenFaults(good), [], file);
    for (const duplicate of duplicates) {
      const placements = {
        first: `${duplicate}${good}`,
        'before jobs': good.replace(/^jobs:\n/m, `${duplicate}jobs:\n`),
        'after jobs': `${good}\n${duplicate}`,
      };
      for (const [place, text] of Object.entries(placements)) {
        assert.notEqual(text, good, `${file}: ${place}`);
        assert.ok(topLevelTokenFaults(text).includes(DUPLICATE_KEY), `${file}: ${JSON.stringify(duplicate)} ${place}`);
      }
    }
  }
});

test('write-all is rejected anywhere in every workflow', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const good = read(file);
    const mutations = [
      good.replace('permissions:\n  contents: read\n', 'permissions: write-all\n'),
      good.replace(/^jobs:\n/m, 'jobs:\n  extra:\n    permissions: write-all\n'),
      `${good}\npermissions: "write-all" # all\n`,
    ];
    for (const text of mutations) {
      assert.notEqual(text, good, file);
      assert.ok(topLevelTokenFaults(text).includes(WRITE_ALL), file);
    }
  }
});

// #666: YAML can spell a key or a grant so that the plain words never appear in the file.
test('a top-level permissions key in an unusual YAML spelling is rejected in every workflow', () => {
  const disguises = [
    '"\\x70ermissions": "\\x77rite-all"\n',
    '"\\u0070ermissions": read-all\n',
    '"\\U00000070ermissions": read-all\n',
    '!!str permissions: read-all\n',
    '&token permissions: read-all\n',
    '? !!str permissions\n: read-all\n',
    '? # the key is on the next line\n  permissions\n: read-all\n',
    '? >-\n  permissions\n: read-all\n',
    '? "permis\\\n  sions"\n: read-all\n',
  ];
  for (const file of readdirSync(WORKFLOW_DIR)) {
    const good = read(file);
    const missed = disguises.filter((disguise) => [`${disguise}${good}`, `${good}\n${disguise}`]
      .some((text) => topLevelTokenFaults(text).length === 0));
    assert.deepEqual(missed, [], file);
  }
});

test('a disguised grant in any job of any other workflow is refused', () => {
  for (const file of readdirSync(WORKFLOW_DIR)) {
    if (ALLOWLIST.includes(file)) continue;
    const good = read(file);
    assert.notEqual(withJobGrant(good, ''), good, file);
    const missed = DISGUISED_JOB_GRANTS.filter((grant) => refusedGrants(file, withJobGrant(good, grant)).length === 0);
    assert.deepEqual(missed, [], file);
  }
});

// The Pages checks count the plain words, so an escaped grant beside the two allowed ones must be a fault by itself.
test('an escaped grant added to the Pages deploy job is refused', () => {
  const pages = read(PAGES_FILE);
  const escaped = ['actions: "\\x77rite"', 'actions: "\\u0077rite"', 'actions: "\\U00000077rite"', 'actions: "wri\\\n        te"'];
  const missed = escaped.filter((grant) => {
    const text = pages.replace('id-token: write\n', () => `id-token: write\n      ${grant}\n`);
    assert.notEqual(text, pages);
    return topLevelTokenFaults(text).length === 0;
  });
  assert.deepEqual(missed, []);
});
