// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { compare } from './compare.mjs';
import { digest, evidenceDigests, fileDigest, readJson, request, save, verifyClosure } from './files.mjs';

const targets = { echo: 'run.mjs', journal: 'src/cli.mjs' };
const deadline = 30_000;
const seal = object => digest(JSON.stringify(object));

function regularFiles(root) {
  return readdirSync(root, { recursive: true, withFileTypes: true })
    .filter(entry => !entry.isDirectory())
    .map(entry => join(entry.parentPath, entry.name).slice(root.length + 1)).sort();
}

function selected(root, names) {
  return Object.fromEntries(names.map(name => [name, fileDigest(root, name)]));
}

function portableArtifacts(lock, profile, expected) {
  const { artifacts } = lock;
  if (!isDeepStrictEqual(lock, { profile, artifacts, digest: expected })
      || seal({ profile, artifacts }) !== expected || !artifacts?.['operation.json']) {
    throw new RangeError('Incorrect portable lock shape or digest');
  }
  return artifacts;
}

function supportFiles(selection, kind, profile) {
  return kind === 'portable'
    ? portableArtifacts(selection.portable, profile, selection.portable.digest)
    : selection[kind].files;
}

function providers(env, data) {
  const portable = resolve(env.TRIAL_PORTABLE);
  const journal = resolve(env.TRIAL_JOURNAL);
  const echo = resolve(env.TRIAL_ECHO);
  const lock = readJson(join(portable, 'portable.lock.json'));
  const artifacts = portableArtifacts(lock, data.manifest.profile, env.TRIAL_PORTABLE_DIGEST);
  verifyClosure(portable, artifacts, seal(artifacts));
  const runtime = digest(readFileSync(process.execPath));
  const target = (root, files) => {
    const contents = selected(root, files);
    return { files: contents, pin: seal({ runtime, release: lock.digest, files: contents }) };
  };
  const sources = regularFiles(join(journal, 'src')).map(name => 'src/' + name);
  const selection = {
    freeze: data.freeze, runtime, portable: lock,
    echo: target(echo, [targets.echo]),
    journal: target(journal, ['package.json', ...sources]),
  };
  return { selection, roots: { journal, echo, portable } };
}

export function pin(root, env, data) {
  const { selection, roots } = providers(env, data);
  mkdirSync(root, { mode: 0o700 });
  for (const [kind, source] of Object.entries(roots)) {
    const files = supportFiles(selection, kind, data.manifest.profile);
    for (const name of Object.keys(files)) {
      const to = join(root, 'support', kind, name);
      mkdirSync(dirname(to), { recursive: true });
      copyFileSync(join(source, name), to);
    }
  }
  save(join(root, 'selection.json'), selection);
  return { pin: seal(selection) };
}

function validate(root, data, expectedPin) {
  const lock = readJson(join(root, 'selection.json'));
  if (seal(lock) !== expectedPin || lock.freeze !== data.freeze) throw new RangeError('Selection lock changed');
  const required = [];
  for (const name of [...Object.keys(targets), 'portable']) {
    const files = supportFiles(lock, name, data.manifest.profile);
    verifyClosure(join(root, 'support', name), files, seal(files));
    for (const file of Object.keys(files)) required.push(join(name, file));
  }
  if (!isDeepStrictEqual(required.sort(), regularFiles(join(root, 'support')))) {
    throw new RangeError('Unexpected executable support files');
  }
  return lock;
}

function wireLimit(ceiling, count) {
  const envelope = Buffer.byteLength(JSON.stringify({ steps: [] }) + '\n');
  const separators = Math.max(0, count - 1);
  return ceiling * count + envelope + separators;
}

function decode(bytes) {
  const trace = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  const compact = JSON.stringify(trace);
  if (!bytes.equals(Buffer.from(compact)) && !bytes.equals(Buffer.from(compact + '\n'))) {
    throw new RangeError('Expected one unambiguous compact JSON response');
  }
  return trace;
}

function execute(job, kind, input) {
  const { folder, root, selection, ceiling } = job;
  const evidence = join(folder, kind);
  mkdirSync(evidence);
  const result = spawnSync(process.execPath, [targets[kind]], {
    cwd: join(root, 'support', kind),
    input: JSON.stringify(input) + '\n',
    env: {
      TRIAL_EVIDENCE_DIR: evidence,
      TRIAL_PORTABLE_DIGEST: selection.portable.digest,
      TRIAL_RECIPE: join(root, 'support/portable/operation.json'),
      TRIAL_RECIPE_SHA256: selection.portable.artifacts['operation.json'].slice('sha256:'.length),
    },
    stdio: ['pipe', 'pipe', 'ignore'],
    maxBuffer: wireLimit(ceiling, input.steps.length), timeout: deadline,
  });
  if (result.error || result.status !== 0) throw new RangeError('Driver failed for ' + kind, { cause: result.error });
  const trace = decode(result.stdout);
  evidenceDigests(evidence, trace);
  for (const step of trace.steps) {
    if (Buffer.byteLength(JSON.stringify(step)) > ceiling) throw new RangeError('Oversized response step');
  }
  return trace;
}

function capture(job, name) {
  const { data, folder } = job;
  const input = request(data, name);
  const expected = data.answers[name];
  mkdirSync(folder);
  const echo = execute(job, 'echo', input);
  const journal = execute(job, 'journal', input);
  const traces = { echo, journal };
  const report = compare(expected, traces, data.manifest.limits);
  save(join(folder, 'record.json'), { input, expected, traces, report });
  return report;
}

function summary(results) {
  let shortest = null;
  const failures = { echo: [], journal: [], peer: [] };
  for (const [name, result] of Object.entries(results)) {
    for (const [kind, rows] of Object.entries(failures)) {
      if (result[kind] !== null) rows.push({ name, step: result[kind] });
    }
    if (result.first === null) continue;
    const count = result.first + 1;
    if (!shortest || count < shortest.count) shortest = { name, count };
  }
  return { failures, shortest };
}

export function run(root, data, env, release, only) {
  const selection = validate(root, data, release);
  if (seal(providers(env, data).selection) !== release) throw new RangeError('Source lock changed');
  const names = only ? [only] : Object.keys(data.schedules);
  const results = {};
  const ceiling = data.manifest.outputBytesPerStep;
  for (const name of names) {
    request(data, name);
    const folder = join(root, name);
    results[name] = capture({ root, data, folder, selection, ceiling }, name);
  }
  validate(root, data, release);
  const archive = { release, names, files: selected(root, regularFiles(root)) };
  save(join(root, 'archive.json'), archive);
  // The frozen Echo envelope explicitly declines the profile. Passing a
  // selection-refusal probe or a subset cannot establish portability.
  return { status: 'open', archive: seal(archive), schedules: names.length, ...summary(results) };
}

export function replay(root, data, pin, name, count) {
  const archive = readJson(join(root, 'archive.json'));
  if (seal(archive) !== pin || !archive.names.includes(name)) throw new RangeError('Wrong replay lock or schedule');
  verifyClosure(root, archive.files, seal(archive.files));
  validate(root, data, archive.release);
  const { input, expected, traces } = readJson(join(root, name, 'record.json'));
  if (!isDeepStrictEqual(input, request(data, name)) || !isDeepStrictEqual(expected, data.answers[name])) {
    throw new RangeError('Captured fixture changed');
  }
  if (count !== undefined) {
    const excess = expected.length + 1;
    if (count !== excess) request(data, name, count);
    for (const trace of Object.values(traces)) trace.steps = trace.steps.slice(0, count);
  }
  return compare(expected.slice(0, count), traces, data.manifest.limits);
}
