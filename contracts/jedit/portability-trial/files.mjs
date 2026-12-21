// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const home = dirname(fileURLToPath(import.meta.url));
const corpusFiles = ['manifest.json', 'schedules.json', 'answers.json'];

export function digest(bytes) {
  return 'sha256:' + createHash('sha256').update(bytes).digest('hex');
}

export function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function save(path, data) {
  writeFileSync(path, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
}

export function fileDigest(root, relative) {
  const base = realpathSync(root);
  const full = resolve(base, relative);
  if (full !== base + sep + relative || realpathSync(full) !== full || !lstatSync(full).isFile()) {
    throw new RangeError('Expected a regular file inside the selected directory');
  }
  const bytes = readFileSync(full);
  if (bytes.length === 0) throw new RangeError('Empty support file ' + relative);
  return digest(bytes);
}

export function verifyClosure(root, files, pin) {
  if (digest(JSON.stringify(files)) !== pin) throw new RangeError('Wrong executable lock');
  for (const [name, expected] of Object.entries(files)) {
    if (fileDigest(root, name) !== expected) throw new RangeError('Changed support file ' + name);
  }
}

export function evidenceDigests(root, trace) {
  return Object.fromEntries(trace.steps.map(({ evidence }) => [evidence, fileDigest(root, evidence)]));
}

export function corpus() {
  const files = corpusFiles.map(name => fileDigest(home, name).slice('sha256:'.length) + '  ' + name);
  const frozen = readFileSync(resolve(home, 'frozen.sha256'), 'utf8');
  if (files.join('\n') + '\n' !== frozen) throw new RangeError('Changed frozen corpus');
  const [manifest, schedules, answers] = corpusFiles.map(name => readJson(resolve(home, name)));
  return { manifest, schedules, answers, freeze: digest(frozen) };
}

export function request(data, name, count) {
  const { profile, limits, limitsProbes } = data.manifest;
  if (!Object.hasOwn(data.schedules, name)) throw new RangeError('No such schedule');
  const steps = data.schedules[name];
  const size = count ?? steps.length;
  if (!Number.isSafeInteger(size) || size < 1 || size > steps.length) throw new RangeError('Invalid prefix length');
  const { profile: selection = profile, ...overrides } = limitsProbes[name] ?? {};
  return { profile: selection, limits: { ...limits, ...overrides }, steps: steps.slice(0, size) };
}
