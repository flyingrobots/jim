// SPDX-License-Identifier: MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

const fixture = new URL('../../../native/jedit-echo-host/tests/fixtures/replace-range-candidate/', import.meta.url);
const application = new URL('../rope/', import.meta.url);
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

/** Verify the first compiler output before any budget probe modifies the scratch application. */
export function verifyOperation(bytes: Buffer): void {
  const lock = JSON.parse(readFileSync(new URL('edict.build-lock.json', application), 'utf8'));
  const pins = readFileSync(new URL('../edict.toolchain-lock.json', application));
  const installed = readFileSync(new URL('executable-operation-package.cbor', fixture));
  const expected = readFileSync(new URL('executable-operation-package.sha256', fixture), 'utf8').trim();
  if (lock.schema !== 'jim.authored-operation-lock/v1' || lock.toolchainLockSha256 !== digest(pins)) {
    throw new Error('ReplaceRange toolchain differs from the authored operation lock');
  }
  if (digest(bytes) !== lock.packageSha256 || digest(bytes) !== expected || !installed.equals(bytes)) {
    throw new Error('Compiled ReplaceRange differs from the locked product package');
  }
}
