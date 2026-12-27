import './moving-train.ts';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const workflow = readFileSync(new URL('../.github/workflows/pr-changelog.yml', import.meta.url), 'utf8');

test('the fragment gate checks a PR merge with only trusted scripts and read access', () => {
  assert.match(workflow, /^  pull_request:\n    types: \[opened, edited, reopened, synchronize\]/m);
  assert.match(workflow, /^permissions:\n  contents: read\n/m);
  assert.doesNotMatch(workflow, /pull_request_target|secrets\.|\bwrite\b|scripts\/tests|continue-on-error/);
  assert.match(workflow, /ref: \$\{\{ github\.event\.pull_request\.base\.sha \}\}\n +path: base/);
  assert.match(workflow, /ref: \$\{\{ github\.sha \}\}\n +path: candidate\n +fetch-depth: 0/);
  assert.match(workflow, /if: github\.event\.number == 771\n +uses: actions\/checkout@[^\n]+\n +with:\n +ref: '[a-f0-9]{40}'\n +path: bootstrap/);
  const candidate = workflow.split('path: candidate')[1].split(' - name:')[0];
  assert.doesNotMatch(candidate, /sparse-checkout|filter:/);
  assert.doesNotMatch(workflow, /ref: .0{40}./);
  assert.match(workflow, /working-directory: candidate/);
  assert.match(workflow, /PR_NUMBER: \$\{\{ github\.event\.number \}\}/);
  assert.match(workflow, /HEAD_REPO: \$\{\{ github\.event\.pull_request\.head\.repo\.full_name \}\}/);
  assert.match(workflow, /BASE_REPO: \$\{\{ github\.event\.pull_request\.base\.repo\.full_name \}\}/);
  assert.equal(workflow.match(/^ +run:/gm)?.length, 1);
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'fragment-gate-'));
  const cwd = join(root, 'candidate');
  const env = {
    PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'fixture', GIT_AUTHOR_EMAIL: 'ci@example.invalid',
    GIT_COMMITTER_NAME: 'fixture', GIT_COMMITTER_EMAIL: 'ci@example.invalid',
  };
  mkdirSync(cwd);
  const git = (...args) => execFileSync('git', args, { cwd, env, input: '', encoding: 'utf8' }).trim();
  git('init', '-q');
  const tree = git('mktree');
  const base = git('commit-tree', tree, '-m', 'base');
  const head = git('commit-tree', tree, '-p', base, '-m', 'head');
  const merge = git('commit-tree', tree, '-p', base, '-p', head, '-m', 'integration');
  git('update-ref', 'HEAD', merge);
  for (const folder of ['base', 'bootstrap', 'candidate']) {
    const path = join(root, folder, 'scripts');
    mkdirSync(path, { recursive: true });
    const probe = 'import json, sys, os\nprint(json.dumps([' + JSON.stringify(folder) + ', *sys.argv[1:]]))\n';
    writeFileSync(join(path, 'changelog_sections.py'), folder === 'candidate' ? 'raise SystemExit(9)' : probe);
  }
  return { cwd, env, base, head, merge };
}

function execute(repo, overrides) {
  const source = workflow.split('        run: |\n').at(-1).replace(/^          /gm, '');
  const env = {
    ...repo.env, BASE_SHA: repo.base, HEAD_SHA: repo.head, GITHUB_SHA: repo.merge, PR_NUMBER: '812',
    HEAD_REF: 'release/$(false)', HEAD_REPO: 'fork/jim', BASE_REPO: 'flyingrobots/jim',
    PR_CREATED_AT: '2026-12-20T00:00:00Z', PR_BODY: '## Changelog\nnone: fixture', ...overrides,
  };
  return spawnSync('bash', ['-c', source], { cwd: repo.cwd, env, encoding: 'utf8', timeout: 5000 });
}

test('fork and local candidates pass their event identities to the base checker', () => {
  const repo = fixture();
  const args = ['check', '--base', repo.base, '--candidate', repo.merge, '--pr', '812', '--head-ref', 'release/$(false)'];
  for (const same of [true, false]) {
    const result = execute(repo, same ? { HEAD_REPO: 'flyingrobots/jim' } : {});
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), ['base', ...args, ...(same ? ['--same-repo'] : [])]);
  }
});

test('the transition runs both the old base check and the pinned fragment check', () => {
  const repo = fixture();
  const result = execute(repo, { PR_NUMBER: '771' });
  assert.equal(result.status, 0, result.stderr);
  const calls = result.stdout.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(calls, [['base', 'check'], [
    'bootstrap', 'check', '--base', repo.base, '--candidate', repo.merge, '--pr', '771', '--head-ref', 'release/$(false)', '--bootstrap',
  ]]);
});

test('a changed base, head or integration SHA fails before either checker runs', () => {
  const repo = fixture();
  for (const stale of [{ BASE_SHA: repo.head }, { HEAD_SHA: repo.base }, { GITHUB_SHA: repo.head }]) {
    const result = execute(repo, stale);
    assert.equal(result.status, 1, result.stderr);
    assert.equal(result.stdout, '');
  }
});

test('a failing base checker blocks the transition without invoking another checker', () => {
  const repo = fixture();
  writeFileSync(join(repo.cwd, '../base/scripts/changelog_sections.py'), 'raise SystemExit(17)');
  const result = execute(repo, { PR_NUMBER: '771' });
  assert.equal(result.status, 17, result.stderr);
  assert.equal(result.stdout, '');
});

test('incomplete event metadata fails before validation', () => {
  const repo = fixture();
  const result = execute(repo, { HEAD_REF: '' });
  assert.notEqual(result.status, 0);
  assert.equal(result.stdout, '');
});
