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

export function checkout(directory) {
  const root = gitRoot(directory);
  if (!root) throw new Error(`git rev-parse failed in ${directory}. Please run inside a Git checkout.`);
  // Explicit probes support standalone fixture directories.
  function discoverRepoRoot(from) {
    if (from === undefined) return root;
    return gitRoot(from) ?? from;
  }
  return { REPO_ROOT: root, discoverRepoRoot };
}
