// Build the read-only law with the existing bounded pure text profile.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decode } from 'cbor-x';
import { canonicalArtifactDigest } from '../replace-range/tests/verification-evidence.mjs';

const dir = import.meta.dirname;
const text = join(dir, '../replace-range');
const name = 'Transform.edict';
type Build = (cwd: string, field: string) => void;

export function compileAnchors(echo: string, build: Build) {
  const cwd = mkdtempSync(join(tmpdir(), 'jim-anchors-'));
  try {
    cpSync(join(echo, 'schemas/edict-provider/package/v1'), join(cwd, '.build/echo-provider'), { recursive: true });
    cpSync(join(text, 'vendor'), join(cwd, 'vendor'), { recursive: true });
    mkdirSync(join(cwd, 'src'));
    cpSync(join(dir, name), join(cwd, 'src', name));
    const settings = JSON.parse(readFileSync(join(text, 'edict.application.json'), 'utf8'));
    const app = { ...settings, coordinate: 'jedit.text.anchors@1', sources: ['src/' + name] };
    writeFileSync(join(cwd, 'edict.application.json'), JSON.stringify(app, null, 2) + '\n');
    build(cwd, 'application');
    const path = join(cwd, '.build/application');
    const bytes = readFileSync(join(path, 'executable-operation-package.cbor'));
    const report = decode(readFileSync(join(path, 'verification-report.cbor')));
    const digest = canonicalArtifactDigest('echo.operation-package/v1', bytes);
    assert.equal(report.apiVersion, 'echo.operation-package-verifier-report/v1');
    assert.equal(report.outcome, 'accepted');
    assert.equal(report.package.id, 'executable-operation-package.echo');
    assert.deepEqual(report.package.digest, ['sha256', digest]);
    return { bytes, pin: digest.toString('hex') + '\n' };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

export function verifyAnchors(echo: string, build: Build) {
  const { bytes, pin } = compileAnchors(echo, build);
  assert.ok(bytes.equals(readFileSync(join(dir, 'transform.cbor'))), 'anchor package differs from verified build');
  assert.equal(readFileSync(join(dir, 'transform.sha256'), 'utf8'), pin);
}
