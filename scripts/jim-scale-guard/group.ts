import { spawn } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { idleMs, teardownMs } from './manifest.ts';
import type { Group, GroupExit } from './trial.ts';

const killSignal = 'SIGKILL';
const handshake = /^JIM_GUARD_PGID=(\d+)\r?\n/;
const maxHeaderBytes = 80;
const ttyGate = [
  'stty -echo || exit 124',
  'printf "JIM_GUARD_PGID=%d\\n" "$$"',
  'IFS= read -r gate && [ "$gate" = GO ] || exit 124',
  'exec "$@"',
].join('; ');
export interface Session {
  pid: number;
  write(bytes: Uint8Array): boolean;
  end(): void;
}
export interface Observer {
  beforeLaunch?(frozen: import('./manifest.ts').FrozenTrial): Promise<void> | undefined;
  onLaunching?(): void;
  onTimeout?(): void;
  onRelease?(): void;
  onUsage?(usage: import('./trial.ts').Usage): void;
  onStarted?(session: Session): void;
  onBytes?(bytes: Buffer): void;
  signal?: AbortSignal;
}
export interface Invocation {
  argv: string[]; cwd: string; env: Record<string, string>; pty: boolean; streamBytes: number;
}
function signalGroup(pid: number, signal: NodeJS.Signals | 0): boolean {
  try { process.kill(-pid, signal); return true; }
  catch (error) {
    if (error instanceof Error && 'code' in error) {
      if (error.code === 'ESRCH') return false;
      // Darwin can report EPERM while a killed group is exiting. Only ESRCH confirms absence.
      if (error.code === 'EPERM') return true;
    }
    throw error;
  }
}
export interface LaunchResult { group: Group; streamed(): number; wait(ms: number): Promise<void> }
export async function launchGroup(inv: Invocation, observer: Observer): Promise<LaunchResult> {
  const argv = inv.pty
    ? ['/bin/zsh', '-f', '-c', 'exec /usr/bin/script -q /dev/null "$@" < <(/bin/cat)', 'jim-pty',
      '/bin/sh', '-c', ttyGate, 'jim-tty', ...inv.argv]
    : inv.argv;
  const program = argv[0];
  if (!program) throw new RangeError('missing executable');
  const child = spawn(program, argv.slice(1), {
    detached: true, cwd: inv.cwd, env: inv.env, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const wake = new AbortController();
  let closed = false;
  let exited = false;
  let fault = false;
  let streamed = 0;
  let code: number | null = null;
  let signal: string | null = null;
  let header = Buffer.alloc(0);
  let terminalPid = 0;
  child.stdin.on('error', () => { fault = true; });
  child.on('error', () => { fault = true; });
  child.once('exit', (status, why) => { wake.abort(); child.stdin.end(); exited = true; code = status; signal = why; });
  child.once('close', () => { closed = true; });
  function opened(pid: number) {
    observer.onStarted?.({ pid, write: bytes => child.stdin.write(bytes), end: () => child.stdin.end() });
  }
  function deliver(bytes: Buffer) {
    if (fault || !bytes.length) return;
    const room = inv.streamBytes - streamed;
    const part = bytes.subarray(0, room);
    streamed += part.length;
    if (part.length < bytes.length) { fault = true; wake.abort(); }
    if (part.length) observer.onBytes?.(part);
  }
  function dispatch(bytes: Buffer) {
    try {
      if (!inv.pty || terminalPid) return deliver(bytes);
      header = Buffer.concat([header, bytes]);
      const start = handshake.exec(header.subarray(0, maxHeaderBytes).toString());
      if (!start) {
        if (header.length >= maxHeaderBytes || header.includes(10)) fault = true;
        return;
      }
      terminalPid = Number(start[1]);
      if (!Number.isSafeInteger(terminalPid) || terminalPid <= 1 || !signalGroup(terminalPid, 0)) {
        terminalPid = 0; fault = true; return;
      }
      if (observer.signal?.aborted) { signalGroup(terminalPid, killSignal); fault = true; return; }
      observer.onRelease?.();
      child.stdin.write('GO\n');
      opened(terminalPid);
      deliver(header.subarray(start[0].length));
      header = Buffer.alloc(0);
    } catch { fault = true; }
  }
  child.stdout.on('data', dispatch);
  child.stderr.on('data', (bytes: Buffer) => { try { deliver(bytes); } catch { fault = true; } });
  const pid = await new Promise<number>((resolve, reject) => {
    child.once('error', reject);
    child.once('spawn', () => child.pid ? resolve(child.pid) : reject(new RangeError('missing child PID')));
  });
  function interrupt() {
    wake.abort();
    for (const group of terminalPid ? [terminalPid, pid] : [pid]) signalGroup(group, killSignal);
  }
  observer.signal?.addEventListener('abort', interrupt, { once: true });
  if (observer.signal?.aborted) interrupt();
  if (!inv.pty) { try { opened(pid); } catch { fault = true; } }
  async function settle(stop: boolean): Promise<GroupExit> {
    const groups = terminalPid ? [terminalPid, pid] : [pid];
    // A leader that exits while a descendant still owns the group did not complete cleanly.
    const leaked = !stop && groups.some(group => signalGroup(group, 0));
    const active = new Set(groups);
    function confirmExit() {
      for (const group of active) if (!signalGroup(group, stop || leaked ? killSignal : 0)) active.delete(group);
      return active.size === 0;
    }
    confirmExit();
    observer.signal?.removeEventListener('abort', interrupt);
    child.stdin.destroy();
    const deadline = performance.now() + teardownMs;
    while ((!confirmExit() || !closed) && performance.now() < deadline) {
      await delay(idleMs);
    }
    return { code: leaked || fault ? null : code, signal, quiescent: closed && confirmExit() };
  }
  return {
    group: { exited: () => exited, fault: () => fault || (inv.pty && exited && !terminalPid), settle }, streamed: () => streamed,
    wait: ms => delay(ms, undefined, { signal: wake.signal }).catch(() => undefined),
  };
}
