// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>

import { isDeepStrictEqual } from 'node:util';

const identityFields = ['revision', 'decision', 'cursor'];
const rowFields = ['cost', 'evidence', 'public'];
const settled = { applied: 'Applied', stale: 'StaleRevision' };
const invalid = Symbol('invalid observation');

export function singleWinner(terminals) {
  const legal = [settled.applied, settled.stale];
  return isDeepStrictEqual([...terminals].sort(), legal.sort());
}

function fields(value, keys) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && isDeepStrictEqual(Object.keys(value).sort(), keys);
}

function identifier(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

// The first occurrence of a name numbers that identity within its kind.
// Reuse, collision and a different origin all change the resulting sequence.
function normalize(views) {
  const names = new Map(identityFields.map(field => [field, new Map()]));
  return views.map(view => {
    if (!identifier(view?.tag)) return invalid;
    const result = { ...view };
    for (const [key, ids] of names) {
      if (!Object.hasOwn(view, key)) continue;
      const name = view[key];
      if (!identifier(name)) return invalid;
      if (!ids.has(name)) ids.set(name, ids.size);
      result[key] = ids.get(name);
    }
    return result;
  });
}

function projections(trace, limits) {
  if (!fields(trace, ['steps']) || !Array.isArray(trace.steps)) return [invalid];
  return normalize(trace.steps.map(row => {
    if (!fields(row, rowFields) || !identifier(row.evidence)) return invalid;
    if (!Number.isSafeInteger(row.cost) || row.cost < 0 || row.cost > limits.work) return invalid;
    return row.public;
  }));
}

function divergence(left, right) {
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    if (left[i] === invalid || right[i] === invalid || !isDeepStrictEqual(left[i], right[i])) return i;
  }
  return null;
}

export function compare(expected, traces, limits) {
  const oracle = normalize(expected);
  const echo = projections(traces.echo, limits);
  const journal = projections(traces.journal, limits);
  const result = {
    echo: divergence(oracle, echo),
    journal: divergence(oracle, journal),
    peer: divergence(echo, journal),
  };
  const failures = Object.values(result).filter(Number.isInteger);
  return { ...result, first: failures.length ? Math.min(...failures) : null };
}
