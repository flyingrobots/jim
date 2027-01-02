import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkoutEnv } from '../scripts/ci/native-checkout.ts';

test('local Jim verification refuses an ambient provider before reaching the compiler', () => {
  const result = spawnSync(process.execPath, ['edict/jim/verify.mts'], {
    env: { EDICT_REPO: 'absent-compiler', RUST_TOOLCHAIN: '1.96.0', ECHO_REPO: '../echo' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JIM_ECHO_ADMIN is required/);
});

function provider(t) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'jim-pin-')));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', env: checkoutEnv() }).trim();
  run('init', '--bare', '--quiet', 'admin');
  const git = (...args) => run('-C', 'admin', ...args);
  const tree = git('write-tree');
  const pin = git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit-tree', tree, '-m', 'fixture');
  git('update-ref', 'HEAD', pin);
  git('config', '--local', 'jim.owner', dir);
  const echo = join(dir, 'provider');
  git('worktree', 'add', '--quiet', '--detach', echo, pin);
  return { dir, echo, pin, admin: join(dir, 'admin'), git };
}

test('the Git adapter checks actual custody, revision, cleanliness and exclusive worktree use', async t => {
  const { inspectProvider } = await import('../scripts/ci/jim-pin.ts');
  const { dir, echo, pin, admin, git } = provider(t);
  assert.equal(inspectProvider(echo, { admin, owner: dir }, pin), pin);
  assert.throws(() => inspectProvider(echo, { admin, owner: admin }, pin), /custody/);
  git('config', '--local', '--unset', 'jim.owner');
  assert.throws(() => inspectProvider(echo, { admin, owner: dir }, pin), /custody/);
  git('config', '--local', 'jim.owner', dir);
  assert.throws(() => inspectProvider(echo, { admin: dir, owner: dir }, pin), /dedicated/);
  assert.throws(() => inspectProvider(echo, { admin, owner: dir }, '0'.repeat(40)), /clean pinned/);
  writeFileSync(join(echo, 'dirty'), 'changed');
  assert.throws(() => inspectProvider(echo, { admin, owner: dir }, pin), /clean pinned/);
  rmSync(join(echo, 'dirty'));
  git('worktree', 'add', '--quiet', '--detach', join(dir, 'peer'), pin);
  assert.throws(() => inspectProvider(echo, { admin, owner: dir }, pin), /dedicated/);
});

test('the CI adapter accepts only the explicitly provisioned clean provider', async t => {
  const { inspectProvider } = await import('../scripts/ci/jim-pin.ts');
  const { dir, echo, pin, admin } = provider(t);
  const ci = join(dir, 'echo');
  execFileSync('git', ['clone', '--quiet', '--no-checkout', admin, ci], { env: checkoutEnv() });
  execFileSync('git', ['-C', ci, 'switch', '--detach', '--quiet', pin], { env: checkoutEnv() });
  assert.equal(inspectProvider(ci, { workspace: dir }, pin), pin);
  assert.throws(() => inspectProvider(echo, { workspace: dir }, pin), /provisioned/);
  assert.throws(() => inspectProvider(ci, { admin: ci, owner: dir }, pin), /dedicated/);
});

test('all three pins and the actual Cargo graph must agree before launch', async () => {
  const { verifyPins } = await import('../scripts/ci/jim-pin.ts');
  const echo = 'a'.repeat(40);
  const edict = 'b'.repeat(40);
  const jim = 'c'.repeat(40);
  const rust = '1.96.0';
  const pins = { echo, edict, rust };
  const probe = { provider: () => echo, compiler: () => edict, runtime: () => echo, revision: () => jim };
  assert.deepEqual(verifyPins(pins, rust, probe), { ...pins, jim, clean: true, isolated: true });
  for (const port of ['provider', 'compiler', 'runtime']) {
    assert.throws(() => verifyPins(pins, rust, { ...probe, [port]: () => jim }), /pin mismatch/, port);
  }
  assert.throws(() => verifyPins(pins, 'stable', probe), /pin mismatch/);
});

test('native manifest and resolved runtime evidence must identify the same Echo revision', async () => {
  const { runtimePin } = await import('../scripts/ci/jim-pin.ts');
  const pin = 'a'.repeat(40);
  const source = 'git+https://github.com/flyingrobots/echo?rev=' + pin;
  const names = ['warp-core', 'echo-wasm-abi', 'echo-edict-canonical', 'echo-registry-api'];
  const host = { name: 'jedit-echo-host', dependencies: names.map(name => ({ name, source })) };
  const engines = names.map(name => ({ name, source: source + '#' + pin }));
  assert.equal(runtimePin([host, ...engines]), pin);
  for (const pkg of engines) {
    const wrong = engines.map(entry => entry === pkg ? { ...entry, source: entry.source + '0' } : entry);
    assert.throws(() => runtimePin([host, ...wrong]), /runtime/);
  }
  for (const source of [null, 'other', '']) {
    const dependencies = host.dependencies.map(dep => dep.name === 'warp-core' ? { ...dep, source } : dep);
    assert.throws(() => runtimePin([{ ...host, dependencies }, ...engines]), /runtime/);
  }
  assert.throws(() => runtimePin([host, ...engines, engines[0]]), /runtime/);
  assert.throws(() => runtimePin([host]), /runtime/);
});

test('a clean provider must match the pinned manifest bytes, coordinate and identity', async () => {
  const { checkManifest } = await import('../scripts/ci/jim-pin.ts');
  const { createHash } = await import('node:crypto');
  const provider = { coordinate: 'fixture@1', digest: 'sha256:' + 'a'.repeat(64) };
  const bytes = Buffer.from(JSON.stringify({ provider }));
  const manifestSha256 = createHash('sha256').update(bytes).digest('hex');
  const expected = { ...provider, manifestSha256 };
  assert.equal(checkManifest(bytes, expected), manifestSha256);
  for (const field of Object.keys(expected)) {
    assert.throws(() => checkManifest(bytes, { ...expected, [field]: 'different' }), /provider manifest/, field);
  }
  assert.throws(() => checkManifest(Buffer.concat([bytes, Buffer.from(' ')]), expected), /provider manifest/);
});

test('the local target belongs to this Jim worktree and cannot redirect to another worker', async t => {
  const { checkOutput } = await import('../scripts/ci/jim-pin.ts');
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-output-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, '.build', 'verify');
  mkdirSync(target, { recursive: true });
  assert.equal(checkOutput(root, target), target);
  assert.throws(() => checkOutput(root, '.build/verify'), /output/);
  assert.throws(() => checkOutput(root, root), /output/);
  symlinkSync(root, join(root, '.build', 'redirect'));
  assert.throws(() => checkOutput(root, join(root, '.build', 'redirect')), /output/);
});

test('standalone native proof applies the same local custody check', () => {
  const result = spawnSync(process.execPath, ['scripts/ci/native-proof.ts'], {
    env: { EDICT_REPO: 'absent-compiler', RUST_TOOLCHAIN: '1.96.0', ECHO_REPO: '../echo' },
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /JIM_ECHO_ADMIN is required/);
});
