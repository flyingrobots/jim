import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { open, lstat, realpath } from 'node:fs/promises';
import { constants } from 'node:fs';
import { isAbsolute, join, normalize } from 'node:path';
import type { FrozenTrial } from '../jim-scale-guard/macos.ts';
import { sealRuntime, containsPath } from './runtime-seal.ts';
import { maxRssFromDarwinTime } from './darwin.ts';
import type { Accounting } from './darwin.ts';
import type { Lifetimes } from './memory.ts';

const maxRecord = 4096;
async function boundedFile(path: string) {
  const fd = await open(path, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
  try {
    const stat = await fd.stat();
    if (!stat.isFile() || stat.size < 1 || stat.size > maxRecord) throw new RangeError('invalid wait record');
    const bytes = Buffer.alloc(stat.size + 1);
    if ((await fd.read(bytes)).bytesRead !== stat.size) throw new RangeError('changing wait record');
    return bytes.subarray(0, stat.size).toString();
  } finally { await fd.close(); }
}
async function absent(path: string) {
  try { await lstat(path); }
  catch (error) { if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return; throw error; }
  throw new RangeError('wait record already exists');
}
export interface AuditedTree {
  // Reviewed binaries with one asynchronous Node spawn and a leaf native host.
  runtimeRoots: readonly string[]; runtimeDigest: string;
  cliPath: string; cliSha256: string; hostPath: string; hostSha256: string;
}
async function verify(path: string, digest: string) {
  if (!isAbsolute(path) || await realpath(path) !== path || !/^[0-9a-f]{64}$/.test(digest)) throw new RangeError('invalid audited binary');
  const hash = createHash('sha256');
  for await (const part of createReadStream(path)) hash.update(part);
  if (hash.digest('hex') !== digest) throw new RangeError('audited process topology changed');
}
interface ObservedRuntime { guardDigest: string; cliSha256: string; hostSha256: string; runtimeDigest: string }
const observedRuntime = new WeakMap<Lifetimes, ObservedRuntime>();
export function waitedRuntime(lifetimes: Lifetimes) {
  return observedRuntime.get(lifetimes) ?? null;
}

export class DarwinWaitFiles implements Accounting {
  private readonly audit: AuditedTree;
  private readonly report: string;
  private readonly lifetimes: string;
  private guardDigest = '';
  private identity = '';
  private verified = false;
  private command: string[] = [];
  private readonly preload = fileURLToPath(new URL('./observe-cli.ts', import.meta.url));
  private group: number | null = null;
  private constructor(directory: string, audit: AuditedTree) {
    this.report = join(directory, 'cli.rusage');
    this.lifetimes = join(directory, 'host.rusage');
    this.audit = structuredClone(audit);
  }
  static async fresh(directory: string, audit: AuditedTree) {
    if (process.platform !== 'darwin' || process.arch !== 'arm64' || !isAbsolute(directory)
      || normalize(directory) !== directory || await realpath(directory) !== directory) {
      throw new RangeError('unsupported Darwin accounting');
    }
    const result = new DarwinWaitFiles(directory, audit);
    await Promise.all([absent(result.report), absent(result.lifetimes), verify(audit.cliPath, audit.cliSha256), verify(audit.hostPath, audit.hostSha256)]);
    result.identity = await result.seal();
    return result;
  }
  private async seal() {
    const { runtimeRoots, cliPath, hostPath, runtimeDigest } = this.audit;
    const tree = await sealRuntime(runtimeRoots);
    if (tree.digest !== runtimeDigest || !tree.directories.some(dir => containsPath(dir, cliPath))
      || !runtimeRoots.some(root => containsPath(root, hostPath))) throw new RangeError('audited runtime differs');
    const preload = await sealRuntime([this.preload]);
    return [tree.identity, preload.digest, preload.identity].join(':');
  }
  async beforeLaunch(frozen: FrozenTrial) {
    this.verified = false;
    this.guardDigest = '';
    const { writableVolume, argv, env } = frozen.plan;
    const roots = [...this.audit.runtimeRoots, this.preload];
    if (!writableVolume || !containsPath(writableVolume, this.report) || !containsPath(writableVolume, this.lifetimes)
      || roots.some(root => containsPath(writableVolume, root) || containsPath(root, writableVolume))) {
      throw new RangeError('runtime overlaps writable volume or wait records escape it');
    }
    const expected = this.environment();
    if (!this.command.length || argv.length !== this.command.length || argv.some((arg, ix) => arg !== this.command[ix])
      || Object.entries(expected).some(([key, value]) => env[key] !== value)
      || Object.keys(env).some(key => /^(NODE_OPTIONS|NODE_PATH|DYLD_|LD_)/.test(key))) throw new RangeError('changed instrumented launch');
    if (await this.seal() !== this.identity) throw new RangeError('runtime replaced before launch');
    await Promise.all([absent(this.report), absent(this.lifetimes)]);
    this.guardDigest = frozen.digest;
    this.verified = true;
  }
  private environment() {
    return { JIM_METRICS_WAIT_RECORD: this.lifetimes, JIM_METRICS_HOST: this.audit.hostPath,
      JIM_METRICS_CLI_SHA256: this.audit.cliSha256, JIM_METRICS_HOST_SHA256: this.audit.hostSha256,
      JIM_METRICS_RUNTIME_DIGEST: this.audit.runtimeDigest, JIM_METRICS_RUNTIME_IDENTITY: this.identity };
  }
  instrument(argv: string[]) {
    if (argv[0] !== process.execPath || argv[1] !== this.audit.cliPath) throw new RangeError('unexpected CLI entry point');
    this.command = ['/usr/bin/time', '-lp', '-o', this.report, process.execPath, '--disable-warning=ExperimentalWarning',
      '--import', this.preload, ...argv.slice(1)];
    return { argv: [...this.command], env: this.environment() };
  }
  start(group: number) { this.group = group; }
  async finish(): Promise<Lifetimes> {
    if (!this.verified || await this.seal() !== this.identity) throw new RangeError('runtime changed at exit or launch unverified');
    const bytes = maxRssFromDarwinTime(await boundedFile(this.report));
    const line = await boundedFile(this.lifetimes);
    if (!/^\d+ \d+ [01]( \d+)*\n$/.test(line) || !this.group) throw new RangeError('missing waited process');
    const [cli, hostBytes, single, ...hosts] = line.trim().split(' ').map(Number);
    if (!cli || hostBytes === undefined || new Set([this.group, cli, ...hosts]).size !== hosts.length + 2) {
      throw new RangeError('ambiguous process lifetime');
    }
    const highWater = [{ pid: cli, bytes }];
    const host = hosts[0];
    const complete = single === 1 && hosts.length === 1 && host !== undefined;
    if (complete) highWater.push({ pid: host, bytes: hostBytes });
    const lifetimes = { complete, pids: [cli, ...hosts], highWater };
    if (complete) {
      const { cliSha256, hostSha256, runtimeDigest } = this.audit;
      observedRuntime.set(lifetimes, Object.freeze({ guardDigest: this.guardDigest, cliSha256, hostSha256, runtimeDigest }));
    }
    return lifetimes;
  }
  instrumentationPids() { return this.group ? [this.group] : []; }
}
