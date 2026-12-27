// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Transient reading of a validated schema-2 post-state. One conversion per
// subtree identity per reading. Shared children still contribute on each edge.
import { unhex } from './content-address-v1.mts';
import { U64_MAX } from './schema-2-facts.mts';

interface State {
  nodes: ReadonlyMap<string, { type: string; fact: { bytes?: string } }>;
  child(id: string, edge: string): string[];
}

export function addUnits(left: bigint, right: bigint): bigint {
  const total = left + right;
  if (left < 0n || right < 0n || total > U64_MAX) throw new RangeError('arithmetic-overflow');
  return total;
}

export function leafUnits(bytes: Uint8Array): bigint {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  return BigInt(decoder.decode(bytes).length);
}

export function readUnits(state: State, root?: string): bigint {
  const cache = new Map<string, bigint>();
  function visit(id?: string): bigint {
    if (id === undefined) throw new RangeError('missing child');
    const cached = cache.get(id);
    if (cached !== undefined) return cached;
    const node = state.nodes.get(id);
    if (!node) throw new RangeError('missing node');
    const units = node.fact.bytes !== undefined ? leafUnits(unhex(node.fact.bytes))
      : addUnits(visit(state.child(id, 'left')[0]), visit(state.child(id, 'right')[0]));
    cache.set(id, units);
    return units;
  }
  return root === undefined ? 0n : visit(root);
}
