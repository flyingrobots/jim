#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { recordNative, NATIVE_WITNESS } from './ci/authority-observation.ts';
import { observe } from './ci/native-observer.ts';

const args = process.argv.slice(2);
if (args.some(arg => arg !== '--json')) {
  process.stderr.write('Expected --json or no arguments\n');
  process.exit(2);
}

let report;
try {
  const binary = realpathSync('native/jedit-echo-host/target/debug/jedit-echo-host');
  const override = process.env.JEDIT_ECHO_HOST_BIN;
  if (override && realpathSync(override) !== binary) throw new TypeError('Unexpected host');
  report = observe(binary);
} catch {
  report = { ok: false, operation: NATIVE_WITNESS, message: 'Echo host observer proof failed' };
  process.exitCode = 1;
}
if (process.env.JIM_NATIVE_EVIDENCE) recordNative(process.env.JIM_NATIVE_EVIDENCE, report);
const message = report.ok ? 'Echo recovered Jim receipt ' + report.committed.evidence.receipt : report.message;
console.log(args.length ? JSON.stringify(report, null, 2) : message);
