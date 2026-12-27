// SPDX-License-Identifier: Apache-2.0
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { git, blob } from './changelog_git.mts';

const fields = ['approval','commit','pr','provenance','sha256','sources'];
const provenance = new Set(['original_event','corroborated_recovery']);

function reference(value: object | string | null) {
  if (typeof value !== 'string' || !value || value !== value.trim() || /[\p{C}\p{Z}]/u.test(value.replaceAll(' ',''))) {
    throw Error('Expected a nonempty legacy reference');
  }
  return value;
}

// The schema admits one flat object, string arrays and a single integer.
// Inspect tokens before JSON decoding can collapse duplicate keys or round numbers.
function decode(raw: string) {
  const keys = new Set<string>();
  let objects = 0;
  let integer: bigint | undefined;
  for (const [token, colon] of raw.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?|\{|-?\d+(?:\.\d+)?(?:[Ee][+-]?\d+)?/gs)) {
    if (colon) {
      const key: string = JSON.parse(token.slice(0,-colon.length));
      if (keys.has(key)) throw Error('Duplicate legacy field');
      keys.add(key);
    } else if (token === '{') {
      if (++objects > 1) throw Error('Unexpected nested object');
    } else if (!token.startsWith('"')) {
      if (integer !== undefined || !/^\d+$/.test(token)) throw Error('Expected a single integer');
      integer = BigInt(token);
    }
  }
  const value: object = JSON.parse(raw);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Expected a JSON object');
  if (!('pr' in value) || typeof value.pr !== 'number' || !integer) throw Error('Invalid historical PR number');
  return { ...value, pr:integer };
}

function document(archive: string, directory: string, commit: string) {
  const target = commit + '.json';
  const entries = git('ls-tree','-z',archive + ':.changelog/' + directory).split('\0');
  const matches = entries.filter(line => line.slice(line.indexOf('\t')+1).toLowerCase() === target);
  if (matches.length !== 1) throw Error('Missing or conflicting historical evidence');
  const [header, name] = matches[0].split('\t');
  if (name !== target || !header.startsWith('100644 blob ')) throw Error('Irregular historical evidence');
  const oid = header.slice('100644 blob '.length);
  return { oid, value: decode(blob(oid)) };
}

function bindings(value: object, commit: string) {
  if (!isDeepStrictEqual(Object.keys(value).sort(),fields) || !('commit' in value) || value.commit !== commit) {
    throw Error('Invalid historical fields or merge identity');
  }
  if (!('pr' in value) || typeof value.pr !== 'bigint' || value.pr <= 0n) {
    throw Error('Invalid historical PR number');
  }
  if (!('provenance' in value) || typeof value.provenance !== 'string' || !provenance.has(value.provenance)) {
    throw Error('Unestablished historical provenance');
  }
  if (!('sources' in value) || !Array.isArray(value.sources) || !value.sources.length ||
      new Set(value.sources.map(reference)).size !== value.sources.length) throw Error('Invalid historical sources');
  if (!('approval' in value) || typeof value.approval !== 'string') throw Error('Missing approval');
  return { pr:value.pr, provenance:value.provenance, approval:reference(value.approval) };
}

export function readLegacy(archive: string, commit: string) {
  const {oid, value} = document(archive,'legacy',commit);
  const approval = document(archive,'approvals',commit).value;
  if (!('text' in value) || typeof value.text !== 'string' || !value.text.trim() || /\p{Cs}/u.test(value.text)) {
    throw Error('Missing or invalid historical release text');
  }
  const { text, ...record } = value;
  const metadata = bindings(record,commit);
  bindings(approval,commit);
  if (!isDeepStrictEqual(record,approval) || !('sha256' in record) ||
      record.sha256 !== createHash('sha256').update(text).digest('hex')) throw Error('Historical approval does not match');
  return { commit, path:'.changelog/legacy/' + commit + '.json', blob:oid, text, ...metadata };
}
