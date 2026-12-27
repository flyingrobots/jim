import { spawnSync } from 'node:child_process';

function gitRoot(directory) {
  const result = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: directory,
    encoding: 'utf8',
  });
  if (result.error) {
    throw new Error('Cannot start git rev-parse. Check the directory and install Git on PATH.', {
      cause: result.error,
    });
  }
  if (result.status === 0) return result.stdout.replace(/\r?\n$/, '');
  return undefined;
}

// Explicit probes support standalone fixture directories.
export function discoverRepoRoot(directory) {
  if (directory === undefined) return REPO_ROOT;
  return gitRoot(directory) ?? directory;
}

function checkoutRoot() {
  const directory = process.cwd();
  const root = gitRoot(directory);
  if (!root) throw new Error(`git rev-parse failed in ${directory}. Please run inside a Git checkout.`);
  return root;
}

export const REPO_ROOT = checkoutRoot();
