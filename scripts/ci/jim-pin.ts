import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import { checkout, checkoutEnv } from './native-checkout.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const revision = z.string().regex(/^[a-f0-9]{40}$/u);
const pinned = z.object({ commit: revision });
const identity = z.object({ coordinate: z.string().min(1), digest: z.string().regex(/^sha256:[a-f0-9]{64}$/u) });
const provider = identity.extend({ manifestSha256: z.string().regex(/^[a-f0-9]{64}$/u) });
const manifestPath = 'schemas/edict-provider/package/v1/provider-manifest.echo.json';
const lock = z.object({
  schema: z.literal('jedit.edict-toolchain-lock/v1'),
  echo: pinned.extend({ provider }), edict: pinned, rust: z.object({ toolchain: z.string().regex(/^\d+\.\d+\.\d+$/u) }),
});
const dependency = z.object({ name: z.string(), source: z.string().nullable() });
const metadata = z.object({ packages: z.array(dependency.extend({ dependencies: z.array(dependency) })) });
const host = 'native/jedit-echo-host/Cargo.toml';
const packages = ['warp-core', 'echo-wasm-abi', 'echo-edict-canonical', 'echo-registry-api'];
const echoSource = 'git+https://github.com/flyingrobots/echo?rev=';
const timeout = 60_000;
const bufferLimit = 32 * 1024 * 1024;
const dedicated = 'Expected a dedicated detached Echo worktree';
type Package = z.infer<typeof dependency> & { dependencies?: z.infer<typeof dependency>[] };
type Custody = { workspace: string } | { admin: string, owner: string };
type Pins = Readonly<{ echo: string, edict: string, rust: string }>;
type Probe = {
  provider: () => string,
  compiler: () => string,
  runtime: () => string,
  revision: () => string,
};

export function verifyPins(pins: Pins, rust: string, probe: Probe) {
  if (rust !== pins.rust || probe.provider() !== pins.echo ||
      probe.compiler() !== pins.edict || probe.runtime() !== pins.echo) {
    throw Error('Jim toolchain pin mismatch');
  }
  return { ...pins, jim: probe.revision(), clean: true, isolated: true };
}

function one(entries: Package[], name: string) {
  const matches = entries.filter(pkg => pkg.name === name);
  if (matches.length !== 1 || !matches[0]) throw Error('Missing or ambiguous native runtime package');
  return matches[0];
}

export function runtimePin(entries: Package[]) {
  const declared = one(entries, 'jedit-echo-host').dependencies ?? [];
  const source = one(declared, 'warp-core').source;
  const pin = source?.slice(echoSource.length);
  if (!pin || source !== echoSource + pin || !revision.safeParse(pin).success) throw Error('Invalid runtime source');
  for (const name of packages) {
    if (one(declared, name).source !== source || one(entries, name).source !== source + '#' + pin) {
      throw Error('Native runtime manifest and lock disagree');
    }
  }
  return pin;
}

function runtime(toolchain: string, ci: boolean) {
  const args = ['run', toolchain, 'cargo', 'metadata', '--format-version', '1', '--locked', '--manifest-path', host];
  if (!ci) args.push('--offline');
  const output = execFileSync('rustup', args, { cwd: root, encoding: 'utf8', maxBuffer: bufferLimit, timeout });
  return runtimePin(metadata.parse(JSON.parse(output)).packages);
}

export function checkManifest(bytes: Buffer, expected: z.infer<typeof provider>) {
  const actual = z.object({ provider: identity }).parse(JSON.parse(bytes.toString('utf8'))).provider;
  const sha = createHash('sha256').update(bytes).digest('hex');
  if (sha !== expected.manifestSha256 || actual.digest !== expected.digest || actual.coordinate !== expected.coordinate) {
    throw Error('Echo provider manifest does not match the Jim toolchain lock');
  }
  return sha;
}

function localCustody(echo: string, admin: string, project: string) {
  const git = (...args: string[]) => execFileSync('git', ['--no-replace-objects', ...args], {
    cwd: echo, encoding: 'utf8', env: checkoutEnv(), timeout,
  });
  const common = realpathSync(git('rev-parse', '--path-format=absolute', '--git-common-dir').trim());
  const owner = realpathSync(admin);
  const records = git('worktree', 'list', '--porcelain', '-z').split('\0\0').filter(Boolean);
  const first = records[0]?.split('\0');
  const worktree = records[1]?.split('\0');
  if (first?.[0] !== 'worktree ' + owner || records.length !== 2 ||
      worktree?.[0] !== 'worktree ' + echo || !worktree.includes('detached')) throw Error(dedicated);
  if (first.includes('bare') ? common !== owner : common !== join(owner, '.git') || existsSync(join(common, 'index'))) {
    throw Error(dedicated);
  }
  const owners = git('config', '--local', '--null', '--list', '--name-only').split('\0').filter(key => key === 'jim.owner');
  if (owners.length !== 1 || git('config', '--local', '--get', 'jim.owner').trim() !== realpathSync(project)) {
    throw Error('Missing or conflicting Jim project custody for Echo');
  }
}

export function inspectProvider(path: string, custody: Custody, expected: string) {
  const echo = realpathSync(path);
  if ('workspace' in custody) {
    if (echo !== join(realpathSync(custody.workspace), 'echo')) throw Error('Expected the provisioned CI provider');
  } else {
    localCustody(echo, custody.admin, custody.owner);
  }
  return checkout(echo, expected);
}

function required(name: string) {
  const value = process.env[name];
  if (!value) throw Error(name + ' is required for Jim verification');
  return value;
}

export function checkOutput(jim: string, output: string) {
  if (!isAbsolute(output) || dirname(output) !== join(realpathSync(jim), '.build') ||
      realpathSync(output) !== output || !statSync(output).isDirectory()) throw Error('Expected a private Jim output directory');
  return output;
}

export function preflight(lockedRust?: string) {
  const ci = process.env['GITHUB_ACTIONS'] === 'true';
  const custody = ci ? { workspace: required('GITHUB_WORKSPACE') } : {
    admin: required('JIM_ECHO_ADMIN'),
    owner: execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: root, env: checkoutEnv(), encoding: 'utf8', timeout,
    }).trim(),
  };
  const echo = required('ECHO_REPO');
  const edict = required('EDICT_REPO');
  const rust = lockedRust ?? required('RUST_TOOLCHAIN');
  if (!ci) checkOutput(root, required('CARGO_TARGET_DIR'));
  const input = lock.parse(JSON.parse(readFileSync(join(root, 'edict/replace-range/edict.toolchain-lock.json'), 'utf8')));
  const pins = { echo: input.echo.commit, edict: input.edict.commit, rust: input.rust.toolchain };
  const evidence = verifyPins(pins, rust, {
    provider: () => {
      const head = inspectProvider(echo, custody, pins.echo);
      checkManifest(readFileSync(join(echo, manifestPath)), input.echo.provider);
      return head;
    },
    compiler: () => checkout(edict, pins.edict),
    runtime: () => runtime(rust, ci),
    revision: () => checkout(root),
  });
  return { echo, edict, rust, evidence };
}

if (import.meta.main) console.log(JSON.stringify(preflight().evidence));
