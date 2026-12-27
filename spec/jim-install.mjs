import { cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

// A stalled or absent executable belongs to an isolated installation.
// Production cannot opt into a test transport via environment variables.
export function isolatedCli(t, binary) {
  const root = mkdtempSync(join(tmpdir(), 'jim-install-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  cpSync('dist', join(root, 'dist'), { recursive: true });
  for (const name of ['package.json', 'node_modules']) symlinkSync(resolve(name), join(root, name));
  if (binary) {
    const dir = join(root, 'native/jedit-echo-host/target/debug');
    mkdirSync(dir, { recursive: true });
    symlinkSync(binary, join(dir, 'jedit-echo-host'));
  }
  return join(root, 'dist/main.js');
}
