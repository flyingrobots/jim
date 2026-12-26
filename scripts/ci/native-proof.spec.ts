import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, replacePackageSha256 } from './authority-observation.ts';
import { traceFromCargo } from './native-trace.ts';

// Synthetic parser input. The Rust witness owns the live values.
function sample() {
  const before = digest('abcabc');
  const commit = digest('commit');
  return {
    coordinate: 'jedit.text.replace_range@2.replaceRange',
    packageSha256: replacePackageSha256(),
    packageAdmission: digest('admission'), invocationAdmission: digest('accepted'),
    invocation: digest('invocation'), receipt: digest('receipt'), commit, tip: commit,
    before, after: digest('abc!'), text: 'abc!',
    legacy: { before, after: before, code: 'generated-operation-unavailable' },
    missingPackage: { before, after: before, code: 'echo-obstructed', reason: 'OperationUnavailable' },
  };
}

function cargo(record: object) {
  return 'running 1 test\nGATE_E ' + JSON.stringify(record) + '\n';
}

test('Gate E requires exactly one observed native operation', () => {
  const output = cargo(sample());
  assert.deepEqual(traceFromCargo(output), sample());
  assert.throws(() => traceFromCargo('running 0 tests'));
  assert.throws(() => traceFromCargo(output + output));
});

test('Gate E rejects a direct edit and incomplete or inconsistent evidence', () => {
  const trace = sample();
  for (const change of [
    { coordinate: 'legacy' }, { packageSha256: digest('other') },
    { packageAdmission: undefined }, { invocationAdmission: undefined }, { invocation: undefined },
    { receipt: undefined }, { tip: digest('other') }, { after: trace.before }, { text: 'wrong' },
    { legacy: undefined }, { missingPackage: undefined },
    { legacy: { ...trace.legacy, after: trace.after } },
    { missingPackage: { ...trace.missingPackage, reason: 'BasisMismatch' } },
    { missingPackage: { ...trace.missingPackage, after: trace.after } },
  ]) {
    assert.throws(() => traceFromCargo(cargo({ ...trace, ...change })), JSON.stringify(change));
  }
});
