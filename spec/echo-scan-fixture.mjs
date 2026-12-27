import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after } from 'node:test';

import { git } from './git-fixture-helpers.mjs';

export const GENERIC = 'pub fn apply(bytes: &[u8]) -> usize { bytes.len() }\n';

// A scratch Echo repository holding `files`, plus a scratch jedit root pinning its head.
export function fixture(files) {
  const base = mkdtempSync(path.join(tmpdir(), 'echo-no-text-'));
  after(() => rmSync(base, { recursive: true }));
  const echo = path.join(base, 'echo');
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(echo, file)), { recursive: true });
    writeFileSync(path.join(echo, file), text);
  }
  git(base, 'init', '-q', echo);
  git(echo, 'add', '.');
  git(echo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'fixture');
  const revision = git(echo, 'rev-parse', 'HEAD');
  const jedit = path.join(base, 'jedit');
  mkdirSync(path.join(jedit, 'edict/replace-range'), { recursive: true });
  writeFileSync(path.join(jedit, 'edict/replace-range/edict.toolchain-lock.json'), JSON.stringify({ echo: { commit: revision } }));
  writeFileSync(path.join(jedit, 'Cargo.lock'),
    `source = "git+https://github.com/flyingrobots/echo?rev=${revision}#${revision}"\n`);
  git(base, 'init', '-q', jedit);
  git(jedit, 'add', '.');
  return { echo, jedit, revision };
}

