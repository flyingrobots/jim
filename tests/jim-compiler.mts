// Preload only in the verifier subprocess. Substitute the external Cargo and
// compiler boundary while exercising the real staging and package checks.
import child from 'node:child_process';
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import threads, { getEnvironmentData, isMainThread, parentPort, setEnvironmentData } from 'node:worker_threads';
import { encode } from 'cbor-x';
import { canonicalArtifactDigest } from '../edict/replace-range/tests/verification-evidence.mjs';

const root = process.env.ECHO_REPO;
if (!root || process.env.RUST_TOOLCHAIN !== 'fixture') throw new Error('Expected fixture environment');
const current = 0;
const arrivals = 1;
const pair = 2;
const counter = 'active-applications';
if (isMainThread) setEnvironmentData(counter, new SharedArrayBuffer(pair * Int32Array.BYTES_PER_ELEMENT));
const shared = getEnvironmentData(counter);
if (!(shared instanceof SharedArrayBuffer)) throw new Error('Missing shared counter');
const active = new Int32Array(shared);
const events = join(root, 'events');
if (isMainThread) {
  const dispatch = join(root, 'dispatch');
  let outstanding = 0;
  let peak = 0;
  let initial = 0;
  class TrackedWorker extends threads.Worker {
    constructor(...args: ConstructorParameters<typeof threads.Worker>) {
      super(...args);
      outstanding++;
      peak = Math.max(peak, outstanding);
      // Snapshot the first synchronous batch before worker exit callbacks can run.
      if (peak === 1 && initial === 0) queueMicrotask(() => { initial = outstanding; });
      this.once('exit', () => { outstanding--; });
    }
  }
  Object.defineProperty(threads, 'Worker', { value: TrackedWorker });
  process.once('exit', () => writeFileSync(dispatch, JSON.stringify({ initial, peak, outstanding })));
}
const ok = { type: 'status', status: 'ok', errors: 0, exitCode: 0 };

function cargo(args: string[]) {
  const target = { name: 'edict', kind: ['bin'] };
  if (args.includes('metadata')) {
    return { workspace_members: ['cli'], packages: [{ id: 'cli', name: 'edict-cli', targets: [target] }] };
  }
  appendFileSync(events, '{"name":"compiler"}\n');
  return { reason: 'compiler-artifact', package_id: 'cli', target, executable: 'fixture' };
}

function application(cwd: string) {
  const entry = JSON.parse(readFileSync(join(cwd, 'edict.application.json'), 'utf8')).sources[0];
  const source = readFileSync(join(cwd, entry), 'utf8');
  if (entry.endsWith('Transform.edict')) return 'transform';
  if (entry.endsWith('Preview.edict')) return 'preview';
  const match = source.match(/^intent (\w+)\(/m);
  if (!match?.[1]) throw new Error('Missing intent');
  return match[1];
}

function emit(cwd: string, name: string) {
  const dir = join(cwd, '.build/application');
  mkdirSync(dir, { recursive: true });
  const path = name === 'transform' ? 'anchors/transform' : 'jim/packages/' + name;
  const bytes = readFileSync(join('edict', path + '.cbor'));
  if (name === 'request' && process.env.FAULT === 'mismatch') bytes.writeUInt8(bytes.readUInt8() ^ 1);
  const digest = canonicalArtifactDigest('echo.operation-package/v1', bytes);
  const report = { apiVersion: 'echo.operation-package-verifier-report/v1', outcome: 'accepted',
    package: { id: 'executable-operation-package.echo', digest: ['sha256', digest] } };
  writeFileSync(join(dir, 'executable-operation-package.cbor'), bytes);
  writeFileSync(join(dir, 'verification-report.cbor'), encode(report));
}

function compile(cwd: string, input: string) {
  if (JSON.parse(input).lawpack) {
    appendFileSync(events, '{"name":"lawpack"}\n');
    return ok;
  }
  const name = application(cwd);
  const count = Atomics.add(active, current, 1) + 1;
  try {
    appendFileSync(events, JSON.stringify({ name, cwd, active: count }) + '\n');
    // Hold the first arrival until a second check enters. The subprocess
    // timeout catches deadlock. Elapsed time never determines overlap.
    if (!isMainThread && Atomics.add(active, arrivals, 1) === 0) {
      Atomics.wait(active, arrivals, 1);
    }
    Atomics.notify(active, arrivals);
    if (name === 'request' && process.env.FAULT === 'missing receipt' && parentPort) {
      Object.defineProperty(parentPort, 'postMessage', { value() {} });
    }
    if (name === 'request' && process.env.FAULT === 'failure') return { ...ok, exitCode: 1 };
    emit(cwd, name);
    return ok;
  } finally {
    Atomics.sub(active, current, 1);
  }
}

Object.defineProperty(child, 'spawnSync', {
  value(command: string, args: string[], options: { cwd: string, input: string }) {
    const result = command === 'cargo' ? cargo(args) : compile(options.cwd, options.input);
    return { status: 0, stdout: JSON.stringify(result), stderr: '' };
  },
});
syncBuiltinESMExports();
