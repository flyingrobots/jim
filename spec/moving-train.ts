import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/pr-changelog.yml', import.meta.url), 'utf8');
const script = workflow.split('        run: |\n').at(-1)?.replace(/^          /gm, '');
assert.ok(script);
assert.match(workflow, /BASE_REF: \$\{\{ github\.event\.pull_request\.base\.ref \}\}/);
const train = 'refs/remotes/origin/TRAIN';
const timeout = 5000;

function history(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'moving-train-'));
  t.after(() => rmSync(root, { recursive: true }));
  const cwd = join(root, 'candidate');
  // An enclosing package must not decide how Node loads the extracted validator.
  writeFileSync(join(root, 'package.json'), JSON.stringify({ type: 'commonjs' }));
  const env = {
    PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1', RUNNER_TEMP: root,
    GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'ci@example.invalid',
    GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'ci@example.invalid',
  };
  const git = (...args: string[]) => execFileSync('git', args, { cwd, env, timeout, encoding: 'utf8' }).trim();
  mkdirSync(join(cwd, '.changelog/fragments'), { recursive: true });
  mkdirSync(join(cwd, 'scripts'));
  git('init', '-q');
  const put = (path: string, text: string) => writeFileSync(join(cwd, path), text);
  function commit(message: string, ...parents: string[]) {
    git('add', '.');
    return git('commit-tree', git('write-tree'), '-m', message, ...parents.flatMap(p => ['-p', p]));
  }
  put('.changelog/format-v1', '1\n');
  const base = commit('event');
  const head = commit('topic', base);
  for (const module of ['sections', 'git', 'history', 'legacy', 'markdown']) {
    const path = 'scripts/changelog_' + module + '.mts';
    copyFileSync(new URL('../' + path, import.meta.url), join(cwd, path));
  }
  put('.changelog/fragments/811.md', 'Earlier integration.');
  const parent = commit('integration', base);
  const tip = commit('later', parent);
  git('update-ref', train, tip);
  put('scripts/changelog_sections.mts', '');
  put('.changelog/fragments/812.md', 'This integration.');
  const merge = commit('proposal', parent, head);
  function run(sha = merge, overrides = {}) {
    git('update-ref', 'HEAD', sha);
    return spawnSync('bash', ['-c', String(script)], { cwd, timeout, encoding: 'utf8', env: {
      ...env, BASE_REF: 'TRAIN', BASE_SHA: base, HEAD_SHA: head, GITHUB_SHA: sha,
      HEAD_REF: 'topic', PR_NUMBER: '812', HEAD_REPO: 'fork/jim', BASE_REPO: 'flyingrobots/jim',
      GIT_NO_REPLACE_OBJECTS: '1', ...overrides,
    } });
  }
  return { run, git, put, commit, base, head, parent, tip };
}

test('the merge can lag the fetched TRAIN tip and include a newer fragment', t => {
  const result = history(t).run();
  assert.equal(result.status, 0, result.stderr);
});

test('the verified parent checker rejects a second fragment despite an empty candidate checker', t => {
  const { run, put, commit, parent, head } = history(t);
  put('.changelog/fragments/813.md', 'Extra.');
  const result = run(commit('extra', parent, head));
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /expected exactly one canonical fragment path/);
});

test('movement requires ordered first parents, exact head and a two-parent TRAIN merge', t => {
  const { run, git, commit, base, head, parent, tip } = history(t);
  for (const overrides of [{ BASE_REF: 'other' }, { HEAD_SHA: base }, { BASE_SHA: tip }, { PR_NUMBER: '771' }]) {
    assert.equal(run(undefined, overrides).status, 1);
  }
  for (const sha of [head, commit('octopus', parent, head, base)]) assert.equal(run(sha).status, 1);
  for (const ref of [commit('unrelated'), commit('sibling', base), commit('side', base, parent)]) {
    git('update-ref', train, ref);
    assert.match(run().stderr, /Cannot verify the event base/);
  }
  git('update-ref', train, tip);
  assert.match(run(undefined, { BASE_SHA: head }).stderr, /Cannot verify the event base/);
  git('update-ref', '-d', train);
  assert.match(run().stderr, /Cannot verify the event base/);
});
