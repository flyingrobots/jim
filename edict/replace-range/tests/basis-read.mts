// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { ok } from 'node:assert';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const fixture = new URL('../rope/runtime/fixtures/basis-read-executable-operation-package.hex', import.meta.url);

/** Encode the rebuild so a malformed suffix cannot disappear during hex decoding. */
export function verifyBasisReadHex(rebuilt: Buffer, retained: string): void {
  ok(rebuilt.toString('hex') === retained, 'basis-read consumer fixture differs from the rebuilt package');
}

/** Read only the output of a successful probe build in the private rope tree. */
export function verifyBasisRead(rope: string): void {
  const bytes = readFileSync(join(rope, '.build/basis-read/executable-operation-package.cbor'));
  verifyBasisReadHex(bytes, readFileSync(fixture, 'utf8'));
}
