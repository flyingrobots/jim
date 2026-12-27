// SPDX-License-Identifier: Apache-2.0
import { spawnSync } from 'node:child_process';

const fullId = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const maxBytes = 64 * 1024;
const timeout = 30_000;
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function command(...args: string[]) {
  const result = spawnSync('git', args, {
    timeout, maxBuffer: 128 * 1024 * 1024, stdio: ['ignore','pipe','pipe'],
    env: { ...process.env, GIT_NO_REPLACE_OBJECTS:'1', GIT_NO_LAZY_FETCH:'1',
      GIT_ALLOW_PROTOCOL:'', GIT_TERMINAL_PROMPT:'0', LC_ALL:'C' },
  });
  if (result.error || result.status !== 0 || result.stderr.length) {
    throw Error('Git ' + args[0] + ' failed or reported an ambiguous or incomplete object');
  }
  return result.stdout;
}

export function git(...args: string[]) {
  return command(...args).toString('utf8');
}

export function blob(oid: string) {
  if (!fullId.test(oid) || Number(git('cat-file','-s',oid)) > maxBytes) throw Error('invalid or oversized release blob');
  return decoder.decode(command('cat-file','blob',oid));
}

export function resolve(ref: string, pinned = false) {
  if (!fullId.test(ref)) {
    if (pinned || ref.startsWith('-') || !/^[A-Za-z0-9_./-]+$/.test(ref)) throw Error('expected a full commit ID or unambiguous ref');
    if (ref !== 'HEAD' && !git('rev-parse','--symbolic-full-name','--verify','--end-of-options',ref).trim()) {
      throw Error('boundary is not a ref');
    }
  }
  const oid = git('rev-parse','--verify','--end-of-options',ref + '^{commit}').trim();
  if (!fullId.test(oid) || (fullId.test(ref) && oid !== ref)) throw Error('pin must name a commit');
  return oid;
}
