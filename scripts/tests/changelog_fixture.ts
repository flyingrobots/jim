import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { TestContext } from 'node:test';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

export const first = '.changelog/fragments/771.md';
export const marker = '.changelog/format-v1';
export const note = '.changelog/fragments/9.md';
export const log = 'CHANGELOG.md';
export const initial = '# Notes\n\n## Unreleased\n';
const cli = fileURLToPath(new URL('../changelog_sections.mts', import.meta.url));
type Changes = Record<string, string | Buffer | null>;

export function fixture(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'changelog-'));
  t.after(() => rmSync(cwd, { recursive: true }));
  const env = {
    HOME: cwd, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 'test',
    GIT_COMMITTER_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_EMAIL: 'test@example.invalid',
    GIT_AUTHOR_DATE: '2026-01-01T00:00:00Z', GIT_COMMITTER_DATE: '2026-01-01T00:00:00Z',
  };
  function git(args: string[], input: string | Buffer = '') {
    return execFileSync('git', args, { cwd, env, input, encoding: 'utf8', timeout: 5000 }).trim();
  }
  git(['init', '-q']);
  function commit(parent: string, changes: Changes, modes: Record<string,string> = {}, topics: string[] = []) {
    git(['read-tree', parent || '--empty']);
    for (const [path, contents] of Object.entries(changes)) {
      if (contents === null) git(['update-index', '--force-remove', '--', path]);
      else {
        const oid = git(['hash-object', '-w', '--stdin'], contents);
        git(['update-index', '--add', '--cacheinfo', modes[path] ?? '100644', oid, path]);
      }
    }
    const parents = [parent, ...topics].filter(Boolean).flatMap(id => ['-p', id]);
    return git(['commit-tree', git(['write-tree']), '-m', 'fixture', ...parents]);
  }
  const base = commit('', { [log]: initial });
  const old = commit(base, { feature: 'old' });
  const pin = commit(old, { [first]: 'A new start.', [marker]: '1\n' });
  const write = (text: string) => writeFileSync(join(cwd, log), text);
  write(initial);
  function run(status: number, ...args: string[]) {
    const result = spawnSync(process.execPath, [cli, ...args], { env, cwd, encoding: 'utf8', timeout: 15000 });
    assert.ifError(result.error);
    assert.equal(result.status, status, args.join(' ') + result.stderr);
    if (status === 1) assert.ok(JSON.parse(result.stderr).error);
    return result;
  }
  function release(status: number, from: string, to: string, ...extra: string[]) {
    return run(status, 'release', from, to, '1', '--date', '2026-12-20', '--cutover', pin, ...extra);
  }
  function check(status: number, parent: string, end: string, pr: string, ...extra: string[]) {
    return run(status, 'check', '--base', parent, '--candidate', end, '--pr', pr, '--head-ref', 'release/demo', ...extra);
  }
  return { run, git, cwd, base, old, pin, commit, release, check, write, read: () => readFileSync(join(cwd, log), 'utf8') };
}
