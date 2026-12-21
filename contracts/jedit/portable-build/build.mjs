// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { strict as assert } from 'node:assert';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { authoring, checkedOperation } from './profile.mjs';
import { hash, lockPortable, serialize } from './verify.mjs';

const root = import.meta.dirname;
const source = (name) => readFileSync(join(root, name), 'utf8');
const tools = {
  wesley: 'sha256:48e19c9fc47d9d69b684416d61941d5d657f41986b52eb58232770d17ec77da1',
  rustc: 'sha256:40e58455cb920e9d5ff4e3ffa9c5484c629f0f3e7507962a72f26207fddb820a',
  ambyte: 'sha256:1b0026c966f2a110fdf4f43001613a8dbc988661c481e9fa1333d78a77d1c4b5',
  serde: 'sha256:ef3e8925fec88f1b667dc035f25c7d4d9dcff481347b269a35697211eb41ff84',
};

function pinned(name, path) {
  assert.ok(path, 'missing ' + name);
  assert.equal(hash(readFileSync(path)), tools[name], 'wrong tool ' + name);
  return path;
}

function run(cwd, path, args) {
  return execFileSync(path, args, {
    cwd, encoding: 'utf8', stdio: 'pipe', timeout: 15000,
    env: { PATH: '/usr/bin:/bin', HOME: cwd, TMPDIR: cwd },
  });
}

let compiler;
function linkedCompiler() {
  if (compiler) return compiler;
  const directory = mkdtempSync(join(tmpdir(), 'portable-compiler-'));
  const dependencies = process.env.AMBYTE_DEPS;
  assert.ok(dependencies, 'missing AMBYTE_DEPS');
  const syntax = pinned('ambyte', join(dependencies, 'libamblicit_syntax-e065bd91e4bf9af3.rlib'));
  const serde = pinned('serde', join(dependencies, 'libserde_json-38da501630f1a3d9.rlib'));
  const output = join(directory, 'compiler');
  run(directory, pinned('rustc', process.env.RUSTC), [
    '--edition=2024', '-L', 'dependency=' + dependencies,
    '--extern', 'ambyte=' + syntax, '--extern', 'serde_json=' + serde,
    join(root, 'compiler.rs'), '-o', output,
  ]);
  compiler = output;
  return compiler;
}

function lower(directory) {
  const output = run(directory, pinned('wesley', process.env.WESLEY),
    ['schema', 'lower', '--schema', 'model.graphql', '--json']);
  const rows = output.trimEnd().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual(rows.map((row) => row.event), ['run', 'result', 'end']);
  const [start, result, end] = rows;
  assert.equal(start.v, '0.4.0-alpha.2');
  assert.ok(start.run && result.run === start.run && start.run === end.run);
  assert.ok(start.seq < result.seq && result.seq < end.seq && end.status === 0);
  assert.deepEqual(result._schema, { id: 'wesley.schema_lower.result', version: '1.0.0' });
  return result.value;
}

export function buildPortable({ change = (sdl) => sdl, helper = source('guards.edict') } = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'portable-'));
  const write = (name, text) => writeFileSync(join(directory, name), text);
  write('model.graphql', change(source('model.graphql')));
  const shape = lower(directory);
  const operation = checkedOperation(shape);
  // Reject every other structural change, including altered declarations and defaults.
  assert.equal(hash(serialize(shape)), 'sha256:a6ce867a07d7ed8f474a5d4a900b83d1426dd6af34a918cdd39cf57d8a253ad7');
  write('shape.json', serialize(shape));
  write('lawpack.json', serialize(authoring(operation)));
  write('guards.edict', helper);
  const { document, replacement } = operation.limits;
  write('replace.template', source('replace.template').replace('$capacity', document * 2 + replacement));
  run(directory, linkedCompiler(), []);
  const tags = JSON.parse(readFileSync(join(directory, 'ordinals.json'), 'utf8'));
  const guards = tags.map((index) => operation.guards[index]);
  assert.deepEqual(guards, operation.guards, 'compiled decision order differs from the shape contract');
  write('operation.json', serialize({ ...operation, guards }));
  const lock = lockPortable(directory);
  write('portable.lock.json', serialize(lock));
  write('compiler.json', serialize({
    tools, wesleyIR: shape.version, coreAbi: 'edict.core/v1', portable: lock.digest,
    buildInputs: Object.fromEntries(['compiler.rs', 'lower.rs', 'build.mjs', 'profile.mjs', 'verify.mjs', 'replace.template']
      .map((name) => [name, hash(source(name))])),
  }));
  return directory;
}
