import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync } from 'node:fs';
import { z } from 'zod';
import { buildCompiler } from '../../edict/replace-range/tests/compiler.mjs';
import { measureStaticBound } from '../../edict/replace-range/tests/rope-static-bound.mjs';
import { digest, SHA } from './authority-observation.ts';
import { traceFromCargo } from './native-trace.ts';

const HOST = 'native/jedit-echo-host/Cargo.toml';
const WITNESS = 'host::gate_e::native_trace';
const ROPE = 'edict/replace-range/rope';
const PIN = z.object({ commit: SHA });
const Toolchain = z.object({
  schema: z.literal('jedit.edict-toolchain-lock/v1'),
  edict: PIN, echo: PIN, rust: z.object({ toolchain: z.string().min(1) }),
});
const Source = z.object({ name: z.string(), source: z.string().nullable() });
const Metadata = z.object({ packages: z.array(Source) });
const BUILD_TIMEOUT_MS = 600_000;

function checkout(directory: string, expected?: string) {
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, encoding: 'utf8' }).trim();
  const commit = SHA.parse(git('rev-parse', 'HEAD'));
  if (realpathSync(directory) !== realpathSync(git('rev-parse', '--show-toplevel')) ||
      git('status', '--porcelain=v1', '--untracked-files=all') || (expected && commit !== expected)) {
    throw Error('Expected clean pinned checkout');
  }
  return commit;
}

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

let stage = 'checkout';
async function prove() {
  const edict = z.string().min(1).parse(process.env['EDICT_REPO']);
  const echo = z.string().min(1).parse(process.env['ECHO_REPO']);
  const jim = checkout('.', process.env['GITHUB_SHA']);
  const lock = Toolchain.parse(JSON.parse(readFileSync('edict/replace-range/edict.toolchain-lock.json', 'utf8')));
  const toolchain = lock.rust.toolchain;
  checkout(edict, lock.edict.commit);
  checkout(echo, lock.echo.commit);
  stage = 'echo-runtime';
  checkEcho(toolchain, lock.echo.commit);
  stage = 'compilation';
  const compiler = buildCompiler(edict, toolchain);
  // This probe also verifies the first compilation against the installed fixture and lock.
  const build = await measureStaticBound(compiler, echo);
  if (!build.committedCompiles) throw Error('ReplaceRange compilation failed');
  stage = 'native-witness';
  const output = cargo(toolchain, 'test', ['--lib', WITNESS, '--', '--exact', '--nocapture']);
  stage = 'trace';
  const operation = traceFromCargo(output);
  stage = 'final-checkout';
  checkout('.', jim);
  checkout(edict, lock.edict.commit);
  checkout(echo, lock.echo.commit);
  return {
    jim, echo: lock.echo.commit, edict: lock.edict.commit,
    source: ROPE + '/src/ReplaceRange.edict', buildLock: ROPE + '/edict.build-lock.json',
    witness: WITNESS, operations: [operation],
  };
}

const schema = 'jim.native-operation-proof/v1';
try {
  const trace = await prove();
  const traceSha256 = digest(JSON.stringify(trace));
  console.log(JSON.stringify({ schema, verdict: 'pass', trace, traceSha256 }));
} catch {
  console.log(JSON.stringify({ schema, verdict: 'fail', stage }));
  process.exitCode = 1;
}
