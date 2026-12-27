// SPDX-License-Identifier: MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixture = 'native/jedit-echo-host/tests/fixtures/replace-range-candidate';
export const operationPath = 'edict/replace-range/rope/edict.build-lock.json';
export const provenancePath = fixture + '/provenance.json';
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

export function checkedOperation(root: string, bytes: Buffer) {
  const read = (file: string) => readFileSync(path.join(root, file));
  const lock = JSON.parse(read(operationPath).toString());
  const provenance = JSON.parse(read(provenancePath).toString());
  const installed = read(fixture + '/executable-operation-package.cbor');
  const expected = read(fixture + '/executable-operation-package.sha256').toString().trim();
  const hash = digest(bytes);
  if (lock.schema !== 'jim.authored-operation-lock/v1'
    || provenance.schema !== 'jim.replace-range-package-provenance/v1'
    || hash !== lock.packageSha256 || hash !== expected || !installed.equals(bytes)
    || hash !== provenance.package.sha256 || bytes.length !== provenance.package.bytes) {
    throw new Error('Compiled ReplaceRange differs from the locked product package');
  }
  const pins = read('edict/replace-range/edict.toolchain-lock.json');
  return { lock, provenance, pins: JSON.parse(pins.toString()), toolchainLockSha256: digest(pins) };
}

/** Verify the first compiler output before any budget probe modifies the scratch application. */
export function verifyOperation(bytes: Buffer): void {
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const { lock, provenance, pins, toolchainLockSha256 } = checkedOperation(root, bytes);
  if (lock.toolchainLockSha256 !== toolchainLockSha256) {
    throw new Error('ReplaceRange toolchain differs from the authored operation lock');
  }
  if (provenance.echo.commit !== pins.echo.commit || provenance.ambyte.commit !== pins.edict.commit) {
    throw new Error('ReplaceRange toolchain differs from candidate provenance');
  }
}
