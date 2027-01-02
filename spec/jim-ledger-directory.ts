import assert from 'node:assert/strict';
import { test } from 'node:test';
import { linkSync, mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { WalDirectory } from '../scripts/jim-metrics/wal-directory.ts';

for (const fault of ['short', 'symlink', 'hard link', 'oversized read', 'negative offset', 'replaced directory']) {
  test('file reader refuses ' + fault, t => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'wal-boundary-')));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const dir = join(root, 'realm');
    mkdirSync(dir);
    const reader = new WalDirectory(dir);
    assert.equal(reader.existingBytes(), null);
    if (fault === 'replaced directory') {
      renameSync(dir, join(root, 'original'));
      mkdirSync(dir);
    }
    const path = join(dir, 'realm.wal'), other = join(root, 'other');
    writeFileSync(other, Buffer.alloc(100));
    if (fault === 'symlink') symlinkSync(other, path);
    else if (fault === 'hard link') linkSync(other, path);
    else writeFileSync(path, Buffer.alloc(fault === 'short' ? 1 : 100));
    assert.throws(() => reader.visit(file => file.read(fault === 'negative offset' ? -1 : 0, fault === 'oversized read' ? 86 : 2)));
  });
}
