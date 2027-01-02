import assert from 'node:assert/strict';
import test from 'node:test';
import { modelTinyPasses, reconcileTinyPasses } from '../scripts/jim-metrics/ledger-passes.ts';
const a = 'a'.repeat(64), b = 'b'.repeat(64);
const live = [a,b], cold = [a,b];
test('two real or synthetic stamp identities enumerate prepare, settle and cold execution passes', () => {
  const trace = modelTinyPasses(live, cold);
  assert.deepEqual(trace.map(pass => [pass.phase, pass.executions]), [
    ['prepare', [a]], ['settle', [a]], ['prepare', [a,b]], ['settle', [a,b]], ['replay', [a]], ['replay', [a,b]],
  ]);
  assert.deepEqual(reconcileTinyPasses(trace, live), { nthCommand: 4, session: 6, coldRecovery: 3 });
});
for (const fault of ['missing', 'duplicate', 'swapped phase', 'swapped action', 'reverse cold', 'duplicate proposal']) {
  test('refuses tiny identity pass model with ' + fault, () => {
    const recovered = fault === 'reverse cold' ? [b,a] : cold;
    const ids = fault === 'duplicate proposal' ? [a,a] : live;
    const trace = modelTinyPasses(ids, recovered);
    if (fault === 'missing') trace.splice(0, 1);
    if (fault === 'duplicate') trace.splice(1, 0, ...trace.slice(0,1));
    if (fault === 'swapped phase') trace.splice(0, 2, ...trace.slice(0,2).reverse());
    if (fault === 'swapped action') trace.at(-1)?.executions.reverse();
    assert.throws(() => reconcileTinyPasses(trace, ids), /ledger/u);
  });
}
