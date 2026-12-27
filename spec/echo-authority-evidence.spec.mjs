import '../scripts/ci/native-proof.spec.ts';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

const native = 'scripts/jedit-echo-host-witness.mjs';
const reporter = './scripts/ci/authority-reporter.ts';
const witnessSpec = 'spec/jedit-echo-host-witness.spec.mjs';
const commit = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

function fixture(t) {
  const dir = mkdtempSync(path.join(tmpdir(), 'jim-evidence-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const run = (args, options = {}) => spawnSync(process.execPath, args, {
    encoding: 'utf8',
    env: {
      ...process.env, NODE_TEST_CONTEXT: undefined, GITHUB_RUN_ID: '123', GITHUB_RUN_ATTEMPT: '2', GITHUB_SHA: commit,
      JIM_TEST_SHARDS: '["echo-authority"]', JIM_RELEASE_GATE: 'true',
      JIM_NATIVE_EVIDENCE: '', JIM_SHARD_EVIDENCE: '', ...options,
    },
  });
  const parts = path.join(dir, 'parts');
  mkdirSync(parts);
  const file = name => path.join(parts, name + '.json');
  const read = name => JSON.parse(readFileSync(file(name), 'utf8'));
  const witness = env => run([native, '--json'], { JIM_NATIVE_EVIDENCE: file('native'), ...env });
  const shard = (spec = witnessSpec, name = 'echo-authority') => run([
    '--test', '--test-reporter=' + reporter, '--test-reporter-destination=' + file(name), spec,
  ], { JIM_SHARD_EVIDENCE: name });
  return { dir, parts, file, read, run, witness, shard };
}

test('the live native observation binds only opaque execution evidence to this commit', t => {
  const f = fixture(t);
  const result = f.witness();
  assert.equal(result.status, 0, result.stderr);
  assert.ok(existsSync(f.file('native')), 'release gate did not persist its observation');
  const raw = JSON.parse(result.stdout);
  const part = f.read('native');
  assert.equal(part.build.commit, commit);
  assert.equal(part.gate.native.packagesSha256, raw.packagesSha256);
  assert.equal(part.gate.native.initialBasis, raw.initial.basis);
  assert.deepEqual(part.gate.native.committed, { basis: raw.committed.basis, ...raw.committed.evidence });
  assert.deepEqual(part.gate.native.recovered, part.gate.native.committed);
  assert.ok(!JSON.stringify(part).includes(f.dir));
  assert.doesNotMatch(JSON.stringify(part), /"(text|register|message)"\s*:/);
});

test('an unavailable host records a failed required witness without its diagnostic', t => {
  const f = fixture(t);
  const result = f.witness({ JEDIT_ECHO_HOST_BIN: path.join(f.dir, 'private-host-name') });
  assert.notEqual(result.status, 0);
  assert.ok(existsSync(f.file('native')), 'missing failed observation');
  const part = f.read('native');
  assert.deepEqual(part.gate.witnesses, [{ name: 'native-echo-text-witness', outcome: 'failed' }]);
  assert.ok(!JSON.stringify(part).includes('private-host-name'));
});

test('the reporter counts real test events and never copies arbitrary names or messages', t => {
  const f = fixture(t);
  const spec = path.join(f.dir, 'probes.mjs');
  writeFileSync(spec, [
    "import test from 'node:test';",
    "test('pass', () => {});",
    "test('private failure', () => { throw Error('private detail'); });",
    "test.skip('private skip', () => {});",
  ].join('\n'));
  const result = f.shard(spec, 'misc-fast');
  assert.notEqual(result.status, 0);
  assert.ok(existsSync(f.file('misc-fast')), 'missing structured test observations');
  const part = f.read('misc-fast');
  assert.deepEqual(part.gate.counts, { passed: 1, failed: 1, skipped: 1, cancelled: 0, todo: 0 });
  assert.equal(part.gate.outcome, 'failed');
  assert.ok(!JSON.stringify(part).includes('private'));
});

const cli = 'scripts/ci/authority-manifest.ts';

function collect(f, plan = {}) {
  return f.run([cli, 'collect', f.parts, path.join(f.dir, 'manifest')], plan);
}

// Each tampering case gets independent files from one genuine pair of
// observations. Keep only immutable bytes across test directories.
let observations;
function observed(t) {
  const f = fixture(t);
  if (!observations) {
    const nativeResult = f.witness();
    assert.equal(nativeResult.status, 0, nativeResult.stderr);
    const shard = f.shard();
    assert.equal(shard.status, 0, shard.stderr);
    observations = Object.freeze({
      native: readFileSync(f.file('native'), 'utf8'),
      'echo-authority': readFileSync(f.file('echo-authority'), 'utf8'),
    });
  }
  for (const [name, bytes] of Object.entries(observations)) writeFileSync(f.file(name), bytes);
  return f;
}

function successful(t) {
  const f = observed(t);
  const result = collect(f);
  assert.equal(result.status, 0, result.stderr);
  return { ...f, result, manifest: JSON.parse(readFileSync(path.join(f.dir, 'manifest'), 'utf8')) };
}

test('the versioned manifest and the count summary describe the same runner result', t => {
  const f = successful(t);
  const { manifest } = f;
  const schema = f.run([cli, 'schema']);
  assert.equal(schema.status, 0, schema.stderr);
  assert.equal(JSON.parse(schema.stdout).properties.schema.const, 'jim.authority-evidence/v3');
  assert.equal(manifest.schema, 'jim.authority-evidence/v3');
  assert.deepEqual(manifest.build, { commit, runId: '123', attempt: '2' });
  assert.deepEqual(manifest.gates.map(gate => gate.command), ['npm run ci:shard -- echo-authority', 'npm run release-gate:jedit-echo']);
  const [shard, nativeGate] = manifest.gates;
  assert.equal(shard.witnesses.length, 3);
  assert.ok(shard.witnesses.every(witness => witness.outcome === 'passed'));
  assert.equal(manifest.testTotals.passed, 3);
  assert.match(f.result.stdout, /Node tests.*3 passed.*0 failed.*0 skipped/);
  const jim = readFileSync('edict/jim/src/Jim.edict');
  const pins = JSON.parse(readFileSync('edict/replace-range/edict.toolchain-lock.json', 'utf8'));
  assert.equal(manifest.inputs.sourceSha256, createHash('sha256').update(jim).digest('hex'));
  assert.equal(manifest.inputs.verifierSha256, pins.echo.provider.verifier.sha256);
  assert.equal(nativeGate.native.packagesSha256, manifest.inputs.packagesSha256);
  assert.equal(nativeGate.native.committed.release, manifest.inputs.release);
  assert.equal(nativeGate.native.workspace.isolated, true);
  assert.equal(nativeGate.native.workspace.packageSha256, manifest.inputs.workspacePackageSha256);
  assert.deepEqual(nativeGate.native.committed, nativeGate.native.recovered);
  const lock = JSON.parse(readFileSync('edict/replace-range/edict.build-lock.json', 'utf8'));
  assert.equal(manifest.inputs.edictPackage, lock.artifacts.executablePackage.digest);
  const verify = f.run([cli, 'verify', path.join(f.dir, 'manifest')]);
  assert.equal(verify.status, 0, verify.stderr);
  assert.equal(verify.stdout, f.result.stdout);
});

test('verification refuses foreign builds, wrong plans, absent witnesses and extra fields', t => {
  const f = successful(t);
  const verify = (manifest, env) => {
    writeFileSync(f.file('candidate'), JSON.stringify(manifest));
    return f.run([cli, 'verify', f.file('candidate')], env);
  };
  for (const mutate of [
    m => { m.build.commit = '0'.repeat(40); },
    m => { m.build.attempt = '1'; },
    m => { m.inputs.packagesSha256 = '0'.repeat(64); },
    m => { m.inputs.sourceSha256 = '0'.repeat(64); },
    m => { m.inputs.verifierSha256 = '0'.repeat(64); },
    m => m.gates.pop(),
    m => m.gates.push(m.gates[0]),
    m => m.gates[0].witnesses.pop(),
    m => { m.gates[0].witnesses[0].outcome = 'skipped'; },
    m => { m.gates[1].native.packagesSha256 = '0'.repeat(64); },
    m => { m.gates[1].native.recovered.receipt = '0'.repeat(64); },
    m => { m.gates[1].native.initialBasis = m.gates[1].native.committed.basis; },
    m => { m.gates[1].native.committed.release = '0'.repeat(64); },
    m => { m.gates[1].native.workspace.isolated = false; },
    m => { m.gates[1].native.workspace.packageSha256 = '0'.repeat(64); },
    m => { m.inputs.workspacePackageSha256 = '0'.repeat(64); },
    m => { delete m.gates[1].native.workspace; },
    m => { m.gates[1].native.corridor = 'edict'; },
    m => { m.gates[1].native.secret = 'private path'; },
    m => { m.testTotals.passed += 1; },
  ]) {
    const changed = structuredClone(f.manifest);
    mutate(changed);
    const result = verify(changed);
    assert.equal(result.status, 1, String(mutate));
    assert.doesNotMatch(result.stderr, /private path/);
  }
  assert.equal(verify(f.manifest, { JIM_TEST_SHARDS: '["misc-fast"]' }).status, 1);
  assert.equal(verify(f.manifest, { JIM_RELEASE_GATE: 'false' }).status, 1);
});

test('missing and failed required witnesses remain visible despite a nonzero exit', t => {
  const f = fixture(t);
  const failed = f.witness({ JEDIT_ECHO_HOST_BIN: path.join(f.dir, 'missing') });
  assert.notEqual(failed.status, 0);
  const result = collect(f);
  assert.equal(result.status, 1);
  assert.ok(existsSync(path.join(f.dir, 'manifest')), 'missing manifest for a failed run');
  const m = JSON.parse(readFileSync(path.join(f.dir, 'manifest'), 'utf8'));
  assert.deepEqual(m.gates.map(gate => gate.outcome), ['skipped', 'failed']);
  assert.deepEqual(m.gates[0].witnesses.map(w => w.outcome), ['skipped', 'skipped', 'skipped']);
  assert.match(result.stdout, /native-echo-text-witness.*failed/);
});

test('a successful but filtered run cannot satisfy the required witness set', t => {
  const f = fixture(t);
  const result = f.run(['--test', '--test-name-pattern=delegates to', '--test-reporter=' + reporter,
    '--test-reporter-destination=' + f.file('echo-authority'), witnessSpec], { JIM_SHARD_EVIDENCE: 'echo-authority' });
  assert.equal(result.status, 0, result.stderr);
  const summary = collect(f, { JIM_RELEASE_GATE: 'false' });
  assert.equal(summary.status, 1);
  assert.match(summary.stdout, /Echo host witness proves .*skipped/);
});

test('the workflow carries planned observations to the aggregate and retains failures', () => {
  const workflow = readFileSync('.github/workflows/ci.yml', 'utf8');
  const shard = workflow.slice(workflow.indexOf('  test-shards:'), workflow.indexOf('  quality:'));
  const release = workflow.slice(workflow.indexOf('  release-gate:'), workflow.indexOf('  edict-replace-range:'));
  const check = workflow.slice(workflow.indexOf('  check:'));
  assert.match(shard, /JIM_SHARD_FILE: .*matrix\.shard.*\.json/);
  assert.match(release, /JIM_NATIVE_EVIDENCE: .*native\.json/);
  for (const job of [shard, release]) {
    assert.match(job, /if: .*always\(\).*\n +uses: actions\/upload-artifact@.*\n +with:\n +name: jim-gate-/);
  }
  assert.match(check, /pattern: jim-gate-\*/);
  assert.match(check, /JIM_TEST_SHARDS: .*needs\.plan\.outputs\.test_shards/);
  assert.match(check, /JIM_RELEASE_GATE: .*needs\.plan\.outputs\.release_gate/);
  assert.match(check, /node scripts\/ci\/authority-manifest\.ts collect .*authority\.json.*GITHUB_STEP_SUMMARY/);
  assert.match(check, /if: always\(\).*\n +uses: actions\/upload-artifact@.*\n +with:\n +name: jim-authority-evidence/);
});

test('a malformed, foreign or stale observation fails without dropping the other gate', t => {
  const f = observed(t);
  const clean = f.read('echo-authority');
  for (const part of [
    '{',
    JSON.stringify({ ...clean, build: { ...clean.build, commit: 'f'.repeat(40) } }),
    JSON.stringify({ ...clean, build: { ...clean.build, runId: '333' } }),
    JSON.stringify({ ...clean, build: { ...clean.build, attempt: '1' } }),
    JSON.stringify({ ...clean, gate: { ...clean.gate, name: 'contract-api' } }),
  ]) {
    writeFileSync(f.file('echo-authority'), part);
    const result = collect(f);
    assert.equal(result.status, 1);
    assert.match(result.stdout, /echo-authority.*failed/);
    assert.match(result.stdout, /native-echo-text-witness.*passed/);
  }
});

test('collection independently rejects a foreign Jim release or inconsistent replay', t => {
  const f = successful(t);
  const part = f.read('native');
  for (const field of ['basis', 'receipt', 'observation', 'release', 'reading', 'attempt']) {
    const altered = structuredClone(part);
    altered.gate.native.recovered[field] = '0'.repeat(64);
    writeFileSync(f.file('native'), JSON.stringify(altered));
    assert.equal(collect(f).status, 1, field);
  }
});
