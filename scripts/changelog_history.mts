// SPDX-License-Identifier: Apache-2.0
import { git, blob, resolve } from './changelog_git.mts';
import { readLegacy } from './changelog_legacy.mts';

const root = '.changelog';
const markerPath = root + '/format-v1';
const regular = '100644';
const fragment = /^\.changelog\/fragments\/([1-9][0-9]*)\.md$/;
const markerBytes = '1\n';
const allowed = new Set(['approvals','legacy']);
const maxParents = 2;

function marker(commit: string) {
  const line = git('ls-tree','-z',commit,'--',markerPath);
  if (!line) return false;
  const [mode,kind,oid] = line.split('\t')[0].split(' ');
  if (mode !== regular || kind !== 'blob' || blob(oid) !== markerBytes) throw Error('invalid format marker');
  return true;
}

function reserved(path: string) {
  const folded = path.normalize('NFKC').toLowerCase().replaceAll('\\','/');
  const [first,second] = folded.split('/').map(part => part.replace(/[. ]+$/,''));
  if (first !== root) return false;
  if (!path.startsWith(root + '/')) throw Error('invalid changelog namespace');
  return !allowed.has(second) || !path.startsWith(root + '/' + second + '/');
}

function before(parent: string) {
  if (git('log','--first-parent','--format=%H',parent,'--',markerPath)) throw Error('format marker existed before the cutover');
  if (git('ls-tree','-z','--name-only','-r',parent).split('\0').some(reserved)) throw Error('fragment namespace predates cutover');
}

function addition(parent: string, commit: string, transition: boolean) {
  if (git('rev-list','--parents','-1',commit,'--').trim().split(' ').length > maxParents + 1) {
    throw Error('multiple topic parents are unsupported');
  }
  const fields = git('diff-tree','--no-commit-id','--no-renames','--no-abbrev','--raw','-r','-z',parent,commit,'--').split('\0');
  let record;
  let marked = false;
  const pairs = fields.values();
  for (const header of pairs) {
    if (!header) break;
    const path = pairs.next().value;
    if (!path) throw Error('missing path');
    if (!reserved(path)) continue;
    const [,mode,,oid,status] = header.split(' ');
    if (status !== 'A' || mode !== regular) throw Error('release records must be new non-executable regular files');
    if (path === markerPath && transition && !marked) {
      marked = blob(oid) === markerBytes;
      continue;
    }
    const match = fragment.exec(path);
    if (!match || record) throw Error('expected exactly one canonical fragment path');
    const pr = BigInt(match[1]);
    record = { commit, path, blob:oid, pr, text:blob(oid), provenance:'fragment', approval:null };
  }
  if (!record || marked !== transition) throw Error('missing fragment or cutover marker');
  return record;
}

export function candidate(base: string, head: string, pr: string, release: boolean, bootstrap: boolean) {
  const parent = resolve(base,true);
  const commit = resolve(head,true);
  const transition = !marker(parent);
  if (transition !== bootstrap) throw Error('unexpected cutover state');
  if (transition) before(parent);
  const record = addition(parent,commit,transition);
  if (String(record.pr) !== pr) throw Error('fragment number does not match the pull request');
  if (!release && git('diff-tree','--no-commit-id','-r','--no-renames',parent,commit,'--','CHANGELOG.md')) {
    throw Error('only a same-repository release branch may change CHANGELOG.md');
  }
  return record;
}

function chain(tip: string) {
  return git('rev-list','--first-parent','--reverse',tip,'--').trim().split('\n');
}

function boundaries(start: string, end: string, pin: string) {
  if (git('rev-parse','--is-shallow-repository').trim() !== 'false') throw Error('complete Git history required');
  let commits = chain(end);
  if (!commits.includes(start)) throw Error('FROM must be a first-parent ancestor of TO');
  if (!commits.includes(pin)) {
    commits = chain(pin);
    if (!commits.includes(end)) throw Error('TO and the cutover must be on one first-parent chain');
  }
  const boundary = commits.indexOf(pin);
  if (!boundary || !marker(pin) || marker(commits[boundary-1])) throw Error('cutover pin does not identify the first marker');
  before(commits[boundary-1]);
  return { commits, boundary, first:commits.indexOf(start)+1, last:commits.indexOf(end) };
}

export function history(start: string, end: string, cutover: string, archive?: string) {
  const pin = resolve(cutover,true);
  const source = archive ? resolve(archive,true) : null;
  const { commits, boundary, first, last } = boundaries(start,end,pin);
  const records = [];
  const seen = new Set<bigint>();
  for (let i = Math.min(first,boundary); i <= last; i++) {
    const commit = commits[i];
    if (i < boundary && !source) throw Error('unestablished historical evidence for ' + commit);
    const item = i < boundary && source ? readLegacy(source,commit) : addition(commits[i-1],commit,i === boundary);
    if (seen.has(item.pr)) throw Error('duplicate PR identity ' + item.pr);
    seen.add(item.pr);
    if (i >= first) records.push(item);
  }
  return records;
}
