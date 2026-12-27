import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  buildIdentity, DIGEST, emptyGate, Gate, type GateResult,
  identity, NATIVE, noCounts, Observation, SHA, SHARDS,
} from './authority-observation.ts';

import { packagesSha256, RELEASE, sourceSha256, workspacePackageSha256 } from './native-trace.ts';

const VERSION = 'jim.authority-evidence/v3';
const Inputs = z.strictObject({
  sourceSha256: DIGEST, verifierSha256: DIGEST,
  workspacePackageSha256: DIGEST, packagesSha256: DIGEST, release: DIGEST, echoCommit: SHA, edictCommit: SHA,
  edictPackage: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
const Manifest = z.strictObject({
  schema: z.literal(VERSION),
  build: Observation.shape.build,
  inputs: Inputs,
  gates: z.array(Gate).min(1),
  testTotals: Gate.shape.counts,
});
type Report = z.infer<typeof Manifest>;

function inputs() {
  const lock = JSON.parse(readFileSync('edict/replace-range/edict.build-lock.json', 'utf8'));
  const toolchain = JSON.parse(readFileSync('edict/replace-range/edict.toolchain-lock.json', 'utf8'));
  return Inputs.parse({
    sourceSha256: sourceSha256(), verifierSha256: toolchain.echo.provider.verifier.sha256,
    workspacePackageSha256: workspacePackageSha256(), packagesSha256: packagesSha256(), release: RELEASE,
    echoCommit: toolchain.echo.commit,
    edictCommit: toolchain.edict.commit,
    edictPackage: lock.artifacts.executablePackage.digest,
  });
}

function expectedGates(): GateResult['name'][] {
  const shards = z.array(SHARDS).parse(JSON.parse(process.env['JIM_TEST_SHARDS'] ?? 'null'));
  const release = z.enum(['true', 'false']).parse(process.env['JIM_RELEASE_GATE']);
  if (new Set(shards).size !== shards.length) throw Error('duplicate planned shard');
  return release === 'true' ? [...shards, NATIVE] : shards;
}

function testTotals(gates: GateResult[]) {
  const counts = noCounts();
  for (const gate of gates) {
    if (gate.name === NATIVE) continue;
    const row = gate.counts;
    counts.passed += row.passed;
    counts.failed += row.failed;
    counts.skipped += row.skipped;
    counts.cancelled += row.cancelled;
    counts.todo += row.todo;
  }
  return counts;
}

function readGate(parts: string, name: GateResult['name'], build: Report['build']): GateResult {
  const file = join(parts, name + '.json');
  if (!existsSync(file)) return emptyGate(name);
  try {
    const part = Observation.parse(JSON.parse(readFileSync(file, 'utf8')));
    if (isDeepStrictEqual(part.build, build) && part.gate.name === name) return part.gate;
  } catch {
    // An interrupted writer can leave an empty file. Retain the other observations.
  }
  return { ...emptyGate(name), outcome: 'failed' };
}

function collect(parts: string): Report {
  const build = buildIdentity();
  const expected = expectedGates();
  const files = new Set(expected.map(name => name + '.json'));
  if (existsSync(parts) && readdirSync(parts).some(file => !files.has(file))) throw Error('unexpected observation');
  const gates = expected.map(name => readGate(parts, name, build));
  return Manifest.parse({ schema: VERSION, build, inputs: inputs(), gates, testTotals: testTotals(gates) });
}

function passed(gate: GateResult, pins: Report['inputs']) {
  const { command, required } = identity(gate.name);
  if (gate.command !== command || gate.outcome !== 'passed') return false;
  if (!isDeepStrictEqual(gate.witnesses.map(w => w.name), required)) return false;
  if (!gate.witnesses.every(witness => witness.outcome === 'passed')) return false;
  if (gate.name === NATIVE) {
    const native = gate.native;
    return native?.packagesSha256 === pins.packagesSha256
      && native.workspace.packageSha256 === pins.workspacePackageSha256
      && native.committed.release === pins.release
      && isDeepStrictEqual(gate.counts, { ...noCounts(), passed: 1 });
  }
  const counts = gate.counts;
  return !gate.native && counts.passed >= Math.max(1, required.length) && !counts.failed && !counts.cancelled;
}

function verify(report: Report) {
  const names = report.gates.map(gate => gate.name);
  if (!isDeepStrictEqual(names, expectedGates())) throw Error('gate set differs from plan');
  if (!isDeepStrictEqual(report.build, buildIdentity())) throw Error('build differs from checkout');
  if (!isDeepStrictEqual(report.inputs, inputs())) throw Error('package differs from checkout');
  if (!isDeepStrictEqual(report.testTotals, testTotals(report.gates))) throw Error('test counts differ');
  return report.gates.every(gate => passed(gate, report.inputs));
}

function summary(report: Report, ok: boolean) {
  const totals = report.testTotals;
  const rows = [
    '### Authority evidence for ' + report.build.commit,
    '',
    ok ? 'Required observations passed.' : 'Required observations failed or incomplete.',
    '',
    'Node tests — ' + totals.passed + ' passed, ' + totals.failed + ' failed, ' + totals.skipped
      + ' skipped, ' + totals.cancelled + ' cancelled, ' + totals.todo + ' todo.',
    '',
  ];
  for (const gate of report.gates) {
    rows.push('- ' + gate.command + ' — ' + gate.outcome);
    for (const witness of gate.witnesses) rows.push('  - ' + witness.name + ' — ' + witness.outcome);
  }
  console.log(rows.join('\n'));
}

function main([action, source, output]: string[]) {
  if (action === 'schema') {
    console.log(JSON.stringify(z.toJSONSchema(Manifest), null, 2));
    return;
  }
  if (!source) throw Error('missing source');
  if (action === 'collect' && output) {
    writeFileSync(output, JSON.stringify(collect(source), null, 2) + '\n');
  } else if (action !== 'verify' || output) {
    throw Error('invalid arguments');
  }
  const report = Manifest.parse(JSON.parse(readFileSync(output ?? source, 'utf8')));
  const ok = verify(report);
  summary(report, ok);
  if (!ok) process.exitCode = 1;
}

try {
  main(process.argv.slice(2));
} catch {
  // Never copy paths, raw diagnostics or untrusted artifact values into the summary.
  console.error('Authority evidence rejected. Check the inputs, commit, workflow attempt and required gate set.');
  process.exitCode = 1;
}
