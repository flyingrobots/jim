// The ReplaceRange package that native/jedit-echo-host/tests/replace_range_tick.rs
// runs through Echo's tick is a committed binary fixture. This spec ties it to
// its recorded provenance and to the pins the rest of Jim builds against, and
// asserts the program fields #436 relies on.
import { REPO_ROOT } from '../scripts/ci/repo-root.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { decode } from 'cbor-x';

const DIR = 'native/jedit-echo-host/tests/fixtures/replace-range-candidate';
const root = REPO_ROOT;
const read = (file) => readFileSync(path.join(root, file));
const bytes = read(`${DIR}/executable-operation-package.cbor`);
const provenance = JSON.parse(read(`${DIR}/provenance.json`).toString('utf8'));
const toolchain = JSON.parse(read('edict/replace-range/edict.toolchain-lock.json').toString('utf8'));
const field = (value, key) => (value instanceof Map ? value.get(key) : value[key]);

test('the package fixture is the one its provenance and sidecar name', () => {
  const digest = createHash('sha256').update(bytes).digest('hex');
  assert.equal(read(`${DIR}/executable-operation-package.sha256`).toString('utf8'), `${digest}\n`);
  assert.equal(provenance.package.sha256, digest);
  assert.equal(provenance.package.bytes, bytes.length);
});

test('the package was built at the Echo and Ambyte commits Jim is pinned to', () => {
  assert.equal(provenance.echo.commit, toolchain.echo.commit);
  assert.equal(provenance.ambyte.commit, toolchain.edict.commit);
  const host = read('native/jedit-echo-host/Cargo.toml').toString('utf8');
  assert.ok(host.includes(`rev = "${provenance.echo.commit}"`), 'the host pins the package\'s Echo commit');
});

test('the program carries the effect profile, key declaration and 256 MiB ceiling', () => {
  const program = decode(field(decode(bytes), 'program'));
  const profile = field(program, 'effect_profile');
  assert.equal(field(profile, 'tariff'), 'ambyte-tariff/3');
  assert.equal(field(profile, 'profile'), 'ambyte.effect/v1');
  const bound = field(profile, 'bound');
  assert.equal(field(bound, 'form'), 'constant');
  assert.equal(BigInt(field(bound, 'units')), BigInt(provenance.package.effectBoundUnits));
  assert.ok(field(program, 'key_declaration').length > 0);
  assert.ok(field(program, 'typing_certificate'));
  assert.equal(Number(field(program, 'max_allocated_bytes')), 268_435_456);
  assert.equal(Number(field(program, 'max_allocated_bytes')), provenance.lowering.maxAllocatedBytes);
});
