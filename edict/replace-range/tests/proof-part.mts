// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
import test from 'node:test';

const parts = ['base', 'second', 'third', 'fourth'] as const;
type Part = typeof parts[number];
const selected = process.env.JIM_PROOF_PART;
if (selected !== undefined && !parts.some(part => part === selected)) {
  throw new Error('Invalid JIM_PROOF_PART');
}

// Each call site owns a single part. Without a matrix selection, register
// every case with node:test, just as the local package-chain commands do.
export function proofPart(part: Part) {
  return selected === undefined || part === selected ? test : () => {};
}

export const base = proofPart('base');
