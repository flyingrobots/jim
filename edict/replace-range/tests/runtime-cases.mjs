// Turns each schema-2 fixture row into a runtime case for the 40-row runner:
// the basis graph with resolved schema-2 type ids, the exact invocation input
// of the authored intent, and the row it must satisfy. A Rust consumer
// installs the graph, invokes the locked package and returns an observation
// that tests/support/replace-range-schema-2/judge.mjs judges under the #296
// read-set ruling. Nothing here executes the operation.
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { editSchedule, encodeInput, ScheduleError } from '../../../tests/support/replace-range-schema-2/edit-schedule.mts';

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'contracts', 'jedit',
  'acceptance', 'replace-range-schema-2', 'replace-range-schema-2.fixtures.json');

// A node that ordinary bridge admission refuses is installed straight into
// the store as a declared negative-admission witness, never through the bridge.
const INSTALL = Object.freeze({ 'bridge-admissible': 'bridge', 'requires-non-bridge-writer': 'raw-store-witness' });

function graph(profile, basis) {
  const nodeType = (kind) => profile.nodeTypes[kind].id;
  const atomType = (kind) => profile.atomTypes[kind].id;
  return {
    warpId: profile.warp.id,
    buffers: basis.buffers,
    nodes: basis.nodes.map((node) => ({
      id: node.id, nodeType: nodeType(node.type), atomType: atomType(node.type), atomHex: node.atomHex,
      install: INSTALL[node.admission],
    })),
    edges: basis.edges.map((edge) => ({
      id: edge.id, from: edge.from, to: edge.to, edgeType: profile.edgeTypes[edge.type].id,
    })),
  };
}

// The type ids the edit schedule builder walks by.
function scheduleIds(profile) {
  return {
    leaf: profile.nodeTypes.Leaf.id, branch: profile.nodeTypes.Branch.id,
    root: profile.edgeTypes.root.id, left: profile.edgeTypes.left.id, right: profile.edgeTypes.right.id,
  };
}

// The input carries Jim's checked edit schedule (#432); `inputHex` is its
// exact canonical encoding, which the runners send unchanged.
// `mutate` rewrites the schedule for a negative case; it never touches the graph.
//
// When Jim's builder refuses the plan (#446: it needs more occurrences or
// edges than a schedule admits), the case records that `builderError` and
// still carries the truncated schedule a careless host would send, so the
// operation's own refusal of it stays tested.
export function runtimeCase(profile, row, retained, mutate = (schedule) => schedule, options = {}) {
  const basis = graph(profile, row.basis);
  let builderError;
  let built;
  try {
    built = editSchedule(basis, scheduleIds(profile), row.invocation, options);
  } catch (error) {
    if (!(error instanceof ScheduleError)) throw error;
    builderError = error.kind;
    built = editSchedule(basis, scheduleIds(profile), row.invocation, { ...options, truncate: true });
  }
  const schedule = mutate(built);
  return {
    id: row.id, retained, graph: basis,
    input: { warpId: basis.warpId, ...row.invocation, inputHex: encodeInput(basis.warpId, row.invocation, schedule) },
    row, ...(builderError === undefined ? {} : { builderError }),
  };
}

/** Every retained row, then every schema-2 addition, as a runtime case. */
export function runtimeCases(fixtures = FIXTURES) {
  const artifact = JSON.parse(readFileSync(fixtures, 'utf8'));
  return [
    ...artifact.rows.map((row) => runtimeCase(artifact.profile, row, true)),
    ...artifact.additions.map((row) => runtimeCase(artifact.profile, row, false)),
  ];
}
