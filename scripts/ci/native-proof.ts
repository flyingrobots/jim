import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { buildCompiler } from '../../edict/replace-range/tests/compiler.mjs';
import { budgetFindings, compileObserver, declaredBudget, echoCeilings, measureStaticBound } from '../../edict/replace-range/tests/rope-static-bound.mjs';
import { digest, SHA } from './authority-observation.ts';
import { verifyJim } from '../../edict/jim/build.mts';
import { observe } from './native-observer.ts';
import { DIGEST, SOURCE, sourceSha256, WITNESS } from './native-trace.ts';
import { checkout } from './native-checkout.ts';
import { preflight } from './jim-pin.ts';

const HOST = 'native/jedit-echo-host/Cargo.toml';
const ROPE = 'edict/replace-range/rope';
const PIN = z.object({ commit: SHA });
const Provider = z.object({ verifier: z.object({ sha256: DIGEST }) });
const VERIFIER = 'schemas/edict-provider/package/v1/components/verifier.echo-dpo.component.wasm';
const Toolchain = z.object({
  schema: z.literal('jedit.edict-toolchain-lock/v1'),
  edict: PIN, echo: PIN.extend({ provider: Provider }), rust: z.object({ toolchain: z.string().min(1) }),
});
const Source = z.object({ name: z.string(), source: z.string().nullable() });
const Metadata = z.object({ packages: z.array(Source) });
const Executable = z.object({
  reason: z.literal('compiler-artifact'),
  target: z.object({ kind: z.tuple([z.literal('bin')]), name: z.literal('jedit-echo-host') }),
  executable: z.string().min(1),
});
const BUILD_TIMEOUT_MS = 600_000;

function cargo(toolchain: string, command: string, args: string[]) {
  return execFileSync('cargo', ['+' + toolchain, command, '--locked', '--manifest-path', HOST, ...args], {
    timeout: BUILD_TIMEOUT_MS, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
  });
}

function checkEcho(toolchain: string, commit: string) {
  const metadata = cargo(toolchain, 'metadata', ['--format-version', '1']);
  const { packages } = Metadata.parse(JSON.parse(metadata));
  const engines = packages.filter(pkg => pkg.name === 'warp-core');
  const source = 'git+https://github.com/flyingrobots/echo?rev=' + commit + '#' + commit;
  if (engines.length !== 1 || engines[0]?.source !== source) throw Error('unexpected Echo runtime');
}

// Use Cargo's emitted path even when a target triple or custom target directory is configured.
function buildHost(toolchain: string) {
  const output = cargo(toolchain, 'build', ['--bin', 'jedit-echo-host', '--message-format=json-render-diagnostics']);
  const binaries = output.trim().split('\n').flatMap(line => {
    const artifact = Executable.safeParse(JSON.parse(line));
    return artifact.success ? [artifact.data.executable] : [];
  });
  const [binary] = binaries;
  if (!binary || binaries.length !== 1) throw Error('Expected one Jim host executable');
  return binary;
}

function requiredPath(name: string) {
  const value = process.env[name];
  if (!value) throw Error(name + ' is required');
  return value;
}

let stage = 'checkout';
function checkInputs(edict: string, echo: string, lock: z.infer<typeof Toolchain>) {
  stage = 'edict-checkout';
  checkout(edict, lock.edict.commit);
  stage = 'echo-checkout';
  checkout(echo, lock.echo.commit);
}

async function prove() {
  const edict = requiredPath('EDICT_REPO');
  const echo = requiredPath('ECHO_REPO');
  const lock = Toolchain.parse(JSON.parse(readFileSync('edict/replace-range/edict.toolchain-lock.json', 'utf8')));
  const toolchain = lock.rust.toolchain;
  preflight(toolchain);
  const jim = checkout('.', process.env['GITHUB_SHA']);
  checkInputs(edict, echo, lock);
  stage = 'verifier';
  const verifierSha256 = digest(readFileSync(join(echo, VERIFIER)));
  if (verifierSha256 !== lock.echo.provider.verifier.sha256) throw Error('Echo verifier differs from lock');
  stage = 'echo-runtime';
  checkEcho(toolchain, lock.echo.commit);
  stage = 'compilation';
  const compiler = buildCompiler(edict, toolchain);
  // This probe also verifies the first compilation against the installed fixture and lock.
  const build = await measureStaticBound(compiler, echo);
  if (!build.committedCompiles) throw Error('ReplaceRange compilation failed');
  stage = 'static-bound';
  const budget = declaredBudget(JSON.parse(readFileSync(ROPE + '/edict.lawpack.json', 'utf8')));
  const findings = budgetFindings(build.bound, budget, echoCeilings(echo));
  if (findings.length) throw Error(findings.join(', '));
  stage = 'observer-compilation';
  verifyJim(echo, compileObserver(compiler));
  stage = 'native-witness';
  const binary = buildHost(toolchain);
  stage = 'trace';
  const observer = observe(binary);
  stage = 'final-checkout';
  checkout('.', jim);
  checkInputs(edict, echo, lock);
  return {
    jim, echo: lock.echo.commit, edict: lock.edict.commit,
    source: SOURCE, sourceSha256: sourceSha256(), verifierSha256, ropeBuildLock: ROPE + '/edict.build-lock.json',
    witness: WITNESS, staticBound: build.bound, observer,
  };
}

const schema = 'jim.native-observer-proof/v2';
try {
  const trace = await prove();
  const traceSha256 = digest(JSON.stringify(trace));
  console.log(JSON.stringify({ schema, verdict: 'pass', trace, traceSha256 }));
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Native proof failed');
  console.log(JSON.stringify({ schema, verdict: 'fail', stage }));
  process.exitCode = 1;
}
