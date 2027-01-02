import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { LedgerError, requireLedger, walFormat } from './wal-metadata.ts';
import type { MetadataFile, MetadataSource } from './wal-metadata.ts';

const identity = (s: NonNullable<ReturnType<typeof lstatSync>>) => [s.dev, s.ino, s.birthtimeMs].join('/');
const version = (s: NonNullable<ReturnType<typeof lstatSync>>) => [identity(s), s.size, s.ctimeMs, s.mtimeMs, s.nlink].join('/');

// Capture a dedicated canonical directory before starting Echo. One descriptor per completed frame.
export class WalDirectory implements MetadataSource {
  private readonly path: string;
  private readonly root: string;
  private readonly directoryId: string;
  constructor(directory: string) {
    const info = lstatSync(directory);
    requireLedger(isAbsolute(directory) && realpathSync(directory) === directory && info.isDirectory(), 'isolated realm path');
    this.root = directory;
    this.directoryId = identity(info);
    this.path = join(directory, 'realm.wal');
  }
  private checkDirectory() {
    requireLedger(realpathSync(this.root) === this.root && identity(lstatSync(this.root)) === this.directoryId, 'realm changed');
  }
  existingBytes() {
    this.checkDirectory();
    const entry = lstatSync(this.path, { throwIfNoEntry: false });
    requireLedger(!entry || (entry.isFile() && entry.nlink === 1), 'unsupported preexisting image');
    return entry?.size ?? null;
  }
  visit<T>(inspect: (file: MetadataFile) => T) {
    this.checkDirectory();
    const fd = openSync(this.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = fstatSync(fd);
      requireLedger(info.isFile() && info.nlink === 1 && version(info) === version(lstatSync(this.path)), 'unsupported WAL');
      const result = inspect({ bytes: info.size, read: (pos, length) => {
        requireLedger(Number.isSafeInteger(pos) && Number.isSafeInteger(length) && pos >= 0 && length > 0
          && length <= walFormat.fields && pos + length <= info.size, 'unbounded read');
        const data = Buffer.alloc(length);
        if (readSync(fd, data, 0, length, pos) !== length) throw new LedgerError('short file read');
        return data;
      } });
      this.checkDirectory();
      requireLedger(version(info) === version(fstatSync(fd)) && version(info) === version(lstatSync(this.path)), 'image changed at barrier');
      return result;
    } finally { closeSync(fd); }
  }
}
