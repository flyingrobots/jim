import { execFileSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { SHA } from './authority-observation.ts';

// Resolve the checkout from cwd even when launched by another Git process.
export function checkoutEnv() {
  const env = { ...process.env };
  for (const key of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY']) {
    delete env[key];
  }
  return env;
}

export function checkout(directory: string, expected?: string) {
  const git = (...args: string[]) => execFileSync('git', ['--no-replace-objects', ...args], { cwd: directory, env: checkoutEnv(), encoding: 'utf8' }).trim();
  const commit = SHA.parse(git('rev-parse', 'HEAD'));
  if (realpathSync(directory) !== realpathSync(git('rev-parse', '--show-toplevel')) ||
      git('status', '--porcelain=v1', '--untracked-files=all') || (expected && commit !== expected)) {
    throw Error('Expected clean pinned checkout');
  }
  return commit;
}
