import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, realpath, open, readdir } from 'node:fs/promises';
import { join, isAbsolute } from 'node:path';

export const containsPath = (root: string, path: string) => root === path || path.startsWith(root + '/');
export async function sealRuntime(roots: readonly string[]) {
  const contents = createHash('sha256'), identities = createHash('sha256');
  const directories: string[] = [];
  async function visit(path: string) {
    const stat = await lstat(path, { bigint: true });
    const identity = (s: typeof stat) => [s.dev, s.ino, s.mode, s.size, s.ctimeNs].join(':');
    const before = identity(stat);
    if (stat.isDirectory()) {
      directories.push(path);
      contents.update(JSON.stringify(['dir', path]));
      for (const name of (await readdir(path)).sort()) await visit(join(path, name));
    } else if (stat.isFile() && stat.nlink === 1n) {
      const fd = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
      try {
        if (identity(await fd.stat({ bigint: true })) !== before) throw new RangeError('runtime replaced');
        const hash = createHash('sha256');
        for await (const part of fd.createReadStream({ autoClose: false })) hash.update(part);
        contents.update(JSON.stringify(['file', path, hash.digest('hex')]));
      } finally { await fd.close(); }
    } else throw new RangeError('unsupported runtime entry or symlink');
    if (identity(await lstat(path, { bigint: true })) !== before) throw new RangeError('runtime changed during verification');
    identities.update(JSON.stringify([path, before]));
  }
  if (!roots.length) throw new RangeError('missing runtime roots');
  for (const root of [...roots].sort()) {
    if (!isAbsolute(root) || root === '/' || root !== await realpath(root)
      || roots.filter(other => containsPath(other, root)).length !== 1) throw new RangeError('invalid or overlapping runtime roots');
    await visit(root);
  }
  return { digest: contents.digest('hex'), identity: identities.digest('hex'), directories };
}
