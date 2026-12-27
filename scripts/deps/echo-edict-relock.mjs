// Moves Jedit to the Echo and Edict commits checked out in two clean
// checkouts (every Cargo manifest in ECHO_PINNED_MANIFESTS included),
// regenerates everything that derives from them, and proves the result with
// the ReplaceRange package chain.
//
//   node scripts/deps/echo-edict-relock.mjs --echo-repo DIR --edict-repo DIR
//
// Run it with the Node, npm, and Rust releases pinned in
// edict/replace-range/edict.toolchain-lock.json; the package chain refuses
// anything else. Any failure (a host that no longer compiles against the new
// Echo, a refused build, a broken package chain) restores every file the run
// manages, so a failed relock leaves the tree as it found it.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decode } from 'cbor-x';
import { relockMutationLock } from './low-u-mutation-relock.mjs';
import { checkedOperation, operationPath, provenancePath } from '../../edict/replace-range/tests/operation-lock.mts';
import { rebuildOperation } from '../../edict/replace-range/tests/rope-static-bound.mjs';
import { buildCompiler } from '../../edict/replace-range/tests/compiler.mjs';
import { buildArtifact } from '../../tests/support/replace-range-schema-2/build-artifact.mts';
import { ARTIFACT_PATH, retainedIds } from '../../tests/support/replace-range-schema-2/generate.mts';

const ECHO_GIT = 'https://github.com/flyingrobots/echo';
const TEXT_LAWPACK = 'jedit.text@1';
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HOST_ROOT = path.join(PROJECT_ROOT, 'native', 'jedit-echo-host');
const APPLICATION_ROOT = path.join(PROJECT_ROOT, 'edict', 'replace-range');
const ORACLE_PATH = path.join(
  PROJECT_ROOT, 'contracts', 'jedit', 'lawpacks', 'replace-range-v1', 'replace-range-v1.oracle.json',
);
const SCHEMA_2_SPEC = 'tests/replace-range-schema-2-fixtures.spec.mjs';
const SCHEMA_2_SIDECAR = ARTIFACT_PATH.replace(/\.json$/, '.sha256');
const PROVIDER_PACKAGE = path.join('schemas', 'edict-provider', 'package', 'v1');
const LOW_U_DIRECTORY = path.join(PROJECT_ROOT, 'edict', 'bounded-read', 'low-u');
const LOW_U_PACKAGE_MANIFEST = 'edict/bounded-read/low-u/package/Cargo.toml';
const ROPE_RUNTIME_MANIFEST = 'edict/replace-range/rope/runtime/Cargo.toml';
/** Every Cargo manifest that pins Echo by revision; the relock moves each one. */
export const ECHO_PINNED_MANIFESTS = Object.freeze([
  'native/jedit-echo-host/Cargo.toml',
  'edict/replace-range/tests/runtime/Cargo.toml',
  ROPE_RUNTIME_MANIFEST,
  LOW_U_PACKAGE_MANIFEST,
]);
export const MANAGED_PATHS = Object.freeze([
  operationPath,
  provenancePath,
  'native/jedit-echo-host/Cargo.toml',
  'native/jedit-echo-host/Cargo.lock',
  'contracts/jedit/lawpacks/replace-range-v1',
  'edict/replace-range/edict.lawpack.json',
  'edict/replace-range/edict.toolchain-lock.json',
  'edict/replace-range/edict.build-lock.json',
  'edict/replace-range/edict.executable-subject-lock.json',
  'edict/replace-range/src',
  'edict/replace-range/vendor',
  'edict/replace-range/tests/runtime/Cargo.toml',
  'edict/replace-range/tests/runtime/Cargo.lock',
  ROPE_RUNTIME_MANIFEST,
  'edict/replace-range/rope/runtime/Cargo.lock',
  LOW_U_PACKAGE_MANIFEST,
  'edict/bounded-read/low-u/package/Cargo.lock',
  'edict/bounded-read/low-u/mutation.lock.json',
  'edict/bounded-read/low-u/low-u-guard-unpriced.patch',
  SCHEMA_2_SPEC,
  ARTIFACT_PATH,
  SCHEMA_2_SIDECAR,
]);
const PROVIDER_COMPONENTS = Object.freeze([
  ['lowerer', 'lowerer.echo-dpo', 'lowerer.echo-dpo.component.wasm'],
  ['verifier', 'verifier.echo-dpo', 'verifier.echo-dpo.component.wasm'],
]);

function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Points every Cargo dependency on `gitUrl` at `rev`. */
export function withGitRev(manifest, gitUrl, rev) {
  const pattern = new RegExp(`(git = "${escapeRegExp(gitUrl)}", rev = ")[0-9a-f]{40}(")`, 'g');
  if (!pattern.test(manifest)) {
    throw new Error(`manifest has no dependency on ${gitUrl}`);
  }
  return manifest.replace(pattern, `$1${rev}$2`);
}

/** Names the Cargo dependencies that come from `gitUrl`. */
export function gitDependencyNames(manifest, gitUrl) {
  const pattern = new RegExp(`^([A-Za-z0-9_-]+) = \\{ git = "${escapeRegExp(gitUrl)}"`, 'gm');
  return [...manifest.matchAll(pattern)].map((match) => match[1]);
}

const PROMOTION_STATUS = path.join('scripts', 'component-promotion-status.sh');
const PROMOTION_PENDING = 3;

/**
 * Refuses an Echo revision whose provider components are not promoted for its
 * own sources (#472, echo#1336). Echo's status script (echo#1338) prints
 * `current` (exit 0) or `pending` (exit 3); anything else is an error, and an
 * Echo too old to carry the script cannot prove its components either.
 */
export function assertPromoted(echoRepository, echoCommit) {
  if (!existsSync(path.join(echoRepository, PROMOTION_STATUS))) {
    throw new Error(`Echo ${echoCommit} has no ${PROMOTION_STATUS} (echo#1338); relock to a revision that has it`);
  }
  const result = spawnSync('bash', [PROMOTION_STATUS, echoCommit], { cwd: echoRepository, encoding: 'utf8' });
  if (result.status === 0 && result.stdout.trim() === 'current') return;
  if (result.status === PROMOTION_PENDING) {
    throw new Error(`Echo ${echoCommit} has unpromoted provider components: its component inputs changed after `
      + 'the last promotion. Wait for the open promotion pull request (or its failure issue) to land in Echo, then '
      + 'relock to that promotion merge commit or a later current one.');
  }
  throw new Error(`the promotion status of Echo ${echoCommit} failed (exit ${result.status}): ${result.error?.message ?? result.stderr.trim()}`);
}

function pinnedHex(spec, name) {
  const matches = [...spec.matchAll(new RegExp(`^const ${name} = '([0-9a-f]{64})';$`, 'gm'))];
  if (matches.length !== 1) throw new Error(`${SCHEMA_2_SPEC} must declare ${name} exactly once`);
  return matches[0];
}

/**
 * Moves the schema-2 fixtures to a relocked oracle (#409). The oracle file's
 * sha256 moves with its provenance, so the spec's RETAINED_ORACLE_SHA256 pin and
 * the fixture artifact follow it. Its 40 cases are frozen: if their digest
 * differs from RETAINED_CASES_SHA256 the relock stops instead of re-pinning.
 */
export function rebaselineSchema2({ spec, oracle }) {
  const cases = pinnedHex(spec, 'RETAINED_CASES_SHA256')[1];
  const actual = sha256Hex(JSON.stringify(JSON.parse(Buffer.from(oracle).toString('utf8')).cases));
  if (actual !== cases) {
    throw new Error(`the retained schema-1 cases changed (${actual} != ${cases}); a relock never re-pins them`);
  }
  const pin = pinnedHex(spec, 'RETAINED_ORACLE_SHA256');
  const oracleSha256 = sha256Hex(oracle);
  const movedSpec = spec.slice(0, pin.index) + pin[0].replace(pin[1], oracleSha256) + spec.slice(pin.index + pin[0].length);
  const artifact = `${JSON.stringify(buildArtifact(retainedIds(oracle), oracleSha256), null, 2)}\n`;
  return { spec: movedSpec, artifact, sidecar: `${sha256Hex(artifact)}\n` };
}

/** Binds the lawpack's compatibility and conformance digests to the oracle. */
export function withOracleDigests(lawpack, { sourceSetHex, oracleSha256Hex }) {
  const bound = structuredClone(lawpack);
  bound.lawpack.compatibility.digest = `sha256:${sourceSetHex}`;
  bound.lawpack.conformanceFixtureCorpus.digest = `sha256:${oracleSha256Hex}`;
  return bound;
}

/** Rewrites the pinned digest of one `use lawpack` import. */
export function withImportDigest(source, lawpack, digest) {
  const pattern = new RegExp(`(use lawpack ${escapeRegExp(lawpack)} digest ")sha256:[0-9a-f]+(")`);
  if (!pattern.test(source)) {
    throw new Error(`source has no import of ${lawpack}`);
  }
  return source.replace(pattern, `$1${digest}$2`);
}

/** Returns the manifest digest Edict published for a lawpack. */
export function lawpackManifestDigest(output) {
  const manifests = output.artifacts.filter((artifact) => artifact.kind === 'manifest');
  if (manifests.length !== 1) {
    throw new Error(`lawpack output must name one manifest artifact, found ${manifests.length}`);
  }
  return manifests[0].digest;
}

function providerResource(manifest, role) {
  const matches = manifest.artifacts.filter((artifact) => artifact.role === role);
  if (matches.length !== 1) {
    throw new Error(`provider must contain one ${role} artifact`);
  }
  return matches[0].resource;
}

function componentPin(root, manifest, [role, fileName]) {
  const resource = providerResource(manifest, role);
  const sha256 = sha256Hex(readFileSync(path.join(root, 'components', fileName)));
  if (resource.digest !== `sha256:${sha256}`) {
    throw new Error(`${role} component bytes disagree with the provider manifest`);
  }
  return { coordinate: resource.coordinate, sha256 };
}

/** Reads the target profile and target IR identities a provider publishes. */
export function adapterTargets(root) {
  const manifest = JSON.parse(readFileSync(path.join(root, 'provider-manifest.echo.json')));
  const profileResource = providerResource(manifest, 'target-profile.echo-dpo');
  const profile = decode(readFileSync(path.join(root, 'generated', 'primary', 'target-profile.echo-dpo.cbor')));
  return {
    acceptedTargetProfile: { id: profileResource.coordinate, digest: profileResource.digest },
    acceptedTargetIr: {
      id: profile.targetIr.id,
      digest: `sha256:${Buffer.from(profile.targetIr.digest[1]).toString('hex')}`,
    },
  };
}

/** Rebinds every target adapter to the given target profile and target IR. */
export function withAdapterTargets(lawpack, { acceptedTargetProfile, acceptedTargetIr }) {
  const bound = structuredClone(lawpack);
  for (const adapter of bound.lawpack.targetAdapters) {
    adapter.acceptedTargetProfile = structuredClone(acceptedTargetProfile);
    adapter.acceptedTargetIr = structuredClone(acceptedTargetIr);
  }
  return bound;
}

/**
 * Runs `action` over managed paths that must start clean, and restores them
 * (removing anything the run created there) if it throws.
 */
export function restoringOnFailure(repository, paths, action) {
  const dirty = run('git', ['-C', repository, 'status', '--porcelain=v1', '--untracked-files=all', '--', ...paths]);
  if (dirty !== '') {
    throw new Error(`managed paths must be clean before relocking:\n${dirty}`);
  }
  try {
    return action();
  } catch (error) {
    run('git', ['-C', repository, 'checkout', '--', ...paths]);
    run('git', ['-C', repository, 'clean', '-fdq', '--', ...paths]);
    throw error;
  }
}

/** Derives the toolchain-lock provider entry from Echo's checked provider package. */
export function providerPins(root) {
  const manifestBytes = readFileSync(path.join(root, 'provider-manifest.echo.json'));
  const manifest = JSON.parse(manifestBytes);
  const [lowerer, verifier] = PROVIDER_COMPONENTS.map(([, role, fileName]) =>
    componentPin(root, manifest, [role, fileName]));
  const targetProfile = providerResource(manifest, 'target-profile.echo-dpo');
  const profile = decode(readFileSync(path.join(root, 'generated', 'primary', 'target-profile.echo-dpo.cbor')));
  return {
    coordinate: manifest.provider.coordinate,
    digest: manifest.provider.digest,
    manifestSha256: sha256Hex(manifestBytes),
    targetProfile: { coordinate: targetProfile.coordinate, digest: targetProfile.digest },
    lowerer,
    verifier: {
      ...verifier,
      contract: {
        coordinate: profile.verifier.id,
        digest: `sha256:${Buffer.from(profile.verifier.digest[1]).toString('hex')}`,
      },
    },
  };
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    throw new Error(`${command} ${args.join(' ')} exited with status ${result.status}`);
  }
  return result.stdout;
}

function readJson(filePath) {
  return JSON.parse(readFileSync(filePath, 'utf8'));
}

function writeJson(filePath, value) {
  writeFileSync(filePath, `${JSON.stringify(value, null, 2)}\n`);
}

function cleanCommit(repository, label) {
  if (run('git', ['-C', repository, 'status', '--porcelain=v1', '--untracked-files=all']) !== '') {
    throw new Error(`${label} checkout must be clean`);
  }
  return run('git', ['-C', repository, 'rev-parse', 'HEAD']).trim();
}

function moveCargoPins(manifestPath, echoCommit) {
  const manifest = readFileSync(manifestPath, 'utf8');
  writeFileSync(manifestPath, withGitRev(manifest, ECHO_GIT, echoCommit));
  const packages = gitDependencyNames(manifest, ECHO_GIT).flatMap((name) => ['-p', name]);
  run('cargo', ['update', '--manifest-path', manifestPath, ...packages]);
}

function buildObserver() {
  run('cargo', ['build', '--manifest-path', path.join(HOST_ROOT, 'Cargo.toml'), '--all-targets']);
}

function edictBuild(compiler, settings) {
  run(compiler, [], {
    cwd: APPLICATION_ROOT,
    input: `${JSON.stringify({ schema: 'edict.compiler.settings/v1', type: 'compilerSettings', operation: 'build', ...settings })}\n`,
  });
}

function relockToolchain(lockPath, { echoRepository, echoCommit, edictCommit, cliVersion }) {
  const lock = readJson(lockPath);
  lock.edict = { ...lock.edict, commit: edictCommit, cliVersion };
  lock.echo = { commit: echoCommit, provider: providerPins(path.join(echoRepository, PROVIDER_PACKAGE)) };
  lock.validation.files = lock.validation.files.map((file) => ({
    path: file.path,
    sha256: sha256Hex(readFileSync(path.join(PROJECT_ROOT, file.path))),
  }));
  writeJson(lockPath, lock);
  return lock;
}

function republishApplication({ echoRepository, edictRepository, toolchain }) {
  const compiler = buildCompiler(edictRepository, toolchain);
  const cliVersion = JSON.parse(run(compiler, ['--version'])).version;
  edictBuild(compiler, { lawpack: 'edict.lawpack.json' });
  const sourcePath = path.join(APPLICATION_ROOT, 'src', 'ReplaceRange.edict');
  const published = readJson(path.join(APPLICATION_ROOT, 'vendor', 'jedit-text', 'edict.lawpack-output.json'));
  writeFileSync(sourcePath, withImportDigest(readFileSync(sourcePath, 'utf8'), TEXT_LAWPACK, lawpackManifestDigest(published)));
  const buildRoot = path.join(APPLICATION_ROOT, '.build');
  rmSync(path.join(buildRoot, 'echo-provider'), { recursive: true, force: true });
  rmSync(path.join(buildRoot, 'application'), { recursive: true, force: true });
  mkdirSync(path.join(buildRoot, 'echo-provider'), { recursive: true });
  cpSync(path.join(echoRepository, PROVIDER_PACKAGE), path.join(buildRoot, 'echo-provider'), { recursive: true });
  edictBuild(compiler, { application: 'edict.application.json' });
  return { compiler, cliVersion };
}

export function refreshOperation(root, bytes) {
  const { lock, provenance, pins, toolchainLockSha256 } = checkedOperation(root, bytes);
  provenance.echo.commit = pins.echo.commit;
  provenance.ambyte.commit = pins.edict.commit;
  writeJson(path.join(root, operationPath), { ...lock, toolchainLockSha256 });
  writeJson(path.join(root, provenancePath), provenance);
}

function parseArguments(argv) {
  const options = {};
  for (let index = 0; index < argv.length; index += 2) {
    options[argv[index]] = argv[index + 1];
  }
  const echoRepository = options['--echo-repo'];
  const edictRepository = options['--edict-repo'];
  if (!echoRepository || !edictRepository || Object.keys(options).length !== 2) {
    throw new Error('usage: echo-edict-relock.mjs --echo-repo DIR --edict-repo DIR');
  }
  return { echoRepository: path.resolve(echoRepository), edictRepository: path.resolve(edictRepository) };
}

function main(argv) {
  const { echoRepository, edictRepository } = parseArguments(argv);
  const echoCommit = cleanCommit(echoRepository, 'Echo');
  const edictCommit = cleanCommit(edictRepository, 'Edict');
  assertPromoted(echoRepository, echoCommit);
  restoringOnFailure(PROJECT_ROOT, MANAGED_PATHS, () =>
    relock({ echoRepository, edictRepository, echoCommit, edictCommit }));
  process.stdout.write(`Jedit now builds against Echo ${echoCommit} and Edict ${edictCommit}.\n`);
}

function relock({ echoRepository, edictRepository, echoCommit, edictCommit }) {
  const lockPath = path.join(APPLICATION_ROOT, 'edict.toolchain-lock.json');
  const toolchain = readJson(lockPath).rust.toolchain;

  for (const manifest of ECHO_PINNED_MANIFESTS) {
    moveCargoPins(path.join(PROJECT_ROOT, manifest), echoCommit);
  }
  // The W9 low-U package rewriter is built only by its mutation run; its lock
  // is moved here, with the two Echo crates it takes.
  run('cargo', [`+${toolchain}`, 'update', '--manifest-path', path.join(PROJECT_ROOT, LOW_U_PACKAGE_MANIFEST),
    '-p', 'echo-edict-canonical', '-p', 'echo-edict-semantic-bound'], { cwd: PROJECT_ROOT });
  // The schema-2 row runner is built only by its own test; move its lock here.
  run('cargo', [`+${toolchain}`, 'update', '--manifest-path', path.join(PROJECT_ROOT, ROPE_RUNTIME_MANIFEST),
    '-p', 'echo-edict-canonical', '-p', 'warp-core'], { cwd: PROJECT_ROOT });
  buildObserver();
  run('npm', ['run', '-s', 'lawpack:replace-range:update'], { cwd: PROJECT_ROOT });

  const lawpackPath = path.join(APPLICATION_ROOT, 'edict.lawpack.json');
  const withOracle = withOracleDigests(readJson(lawpackPath), {
    sourceSetHex: readJson(ORACLE_PATH).sourceSet.digestHex,
    oracleSha256Hex: sha256Hex(readFileSync(ORACLE_PATH)),
  });
  const specPath = path.join(PROJECT_ROOT, SCHEMA_2_SPEC);
  const schema2 = rebaselineSchema2({ spec: readFileSync(specPath, 'utf8'), oracle: readFileSync(ORACLE_PATH) });
  writeFileSync(specPath, schema2.spec);
  writeFileSync(path.join(PROJECT_ROOT, ARTIFACT_PATH), schema2.artifact);
  writeFileSync(path.join(PROJECT_ROOT, SCHEMA_2_SIDECAR), schema2.sidecar);
  writeJson(lawpackPath, withAdapterTargets(withOracle, adapterTargets(path.join(echoRepository, PROVIDER_PACKAGE))));
  const { compiler, cliVersion } = republishApplication({ echoRepository, edictRepository, toolchain });
  relockToolchain(lockPath, { echoRepository, echoCommit, edictCommit, cliVersion });
  refreshOperation(PROJECT_ROOT, rebuildOperation(compiler, echoRepository));
  // The W9 low-U mutation run's lock and vendored patch move with the Echo pin.
  relockMutationLock({ lowUDirectory: LOW_U_DIRECTORY, echoRepository, echoCommit });
  run(process.execPath, [path.join(APPLICATION_ROOT, 'tests', 'assert-build-output.mjs'),
    path.join(APPLICATION_ROOT, '.build', 'application'), '--write-locks'], { cwd: APPLICATION_ROOT });
  run(path.join(APPLICATION_ROOT, 'tests', 'build.sh'), [], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: { ...process.env, ECHO_REPO: echoRepository, EDICT_REPO: edictRepository },
  });
  // The required W9 low-U steps must still pass at the new pins.
  for (const script of ['mutation.sh', 'calibration.sh']) {
    run(path.join(LOW_U_DIRECTORY, script), [], {
      cwd: PROJECT_ROOT,
      stdio: 'inherit',
      env: { ...process.env, ECHO_REPO: echoRepository, EDICT_REPO: edictRepository },
    });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2));
}
