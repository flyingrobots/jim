// The pinned package-chain job supplies the same compiler and Echo provider
// as ReplaceRange. Only exact executable bytes enter the Rust test host.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from 'cbor-x';
import { ropeLawpack } from '../replace-range/tests/rope-lawpack.mjs';
import { canonicalArtifactDigest } from '../replace-range/tests/verification-evidence.mjs';

const rope = join(import.meta.dirname, '../replace-range/rope');
const fixtures = join(import.meta.dirname, '../../native/jedit-echo-host/tests/fixtures/observer');
const applications = [
  ['BranchWindow', 'branchWindow'],
  ['TextWindow', 'textWindow'],
  ['CreateBuffer', 'createBuffer'],
  ['DeclareCheckpoint', 'declareCheckpoint'],
];
type Build = (cwd: string, field: string) => void;

function stage(cwd: string, name: string, intent: string, echo: string) {
  mkdirSync(join(cwd, 'src'), { recursive: true });
  cpSync(join(echo, 'schemas/edict-provider/package/v1'), join(cwd, '.build/echo-provider'), { recursive: true });
  const shared = ['src/Identity.edict', 'src/Codec.edict', 'src/Octets.edict'];
  for (const path of shared) cpSync(join(rope, path), join(cwd, path));
  const entry = join('src', name + '.edict');
  cpSync(join(import.meta.dirname, entry), join(cwd, entry));
  const base = JSON.parse(readFileSync(join(rope, 'edict.application.json'), 'utf8'));
  const application = { ...base, coordinate: `jedit.text.${intent}@2`, sources: [entry, ...shared] };
  const lawpack = ropeLawpack({ closure: false, observer: intent });
  writeFileSync(join(cwd, 'edict.lawpack.json'), JSON.stringify(lawpack, null, 2) + '\n');
  writeFileSync(join(cwd, 'edict.application.json'), JSON.stringify(application, null, 2) + '\n');
}

function verify(cwd: string, name: string) {
  const output = join(cwd, '.build/application');
  const bytes = readFileSync(join(output, 'executable-operation-package.cbor'));
  const report = decode(readFileSync(join(output, 'verification-report.cbor')));
  assert.equal(report.apiVersion, 'echo.operation-package-verifier-report/v1');
  assert.equal(report.outcome, 'accepted');
  assert.equal(report.package.id, 'executable-operation-package.echo');
  const digest = canonicalArtifactDigest('echo.operation-package/v1', bytes);
  assert.deepEqual(report.package.digest, ['sha256', digest]);
  assert.ok(bytes.equals(readFileSync(join(fixtures, name + '.cbor'))), name + ' fixture differs from verified package');
  console.log(name, 'verified', digest.toString('hex'));
}

export function verifyObservers(echo: string, build: Build) {
  const scratch = mkdtempSync(join(tmpdir(), 'observer-'));
  try {
    for (const [name, intent] of applications) {
      const cwd = join(scratch, name);
      stage(cwd, name, intent, echo);
      build(cwd, 'lawpack');
      build(cwd, 'application');
      verify(cwd, name);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
