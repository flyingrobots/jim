import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import { decodeReply, type JimProjection, type JimReply, type keyRequest, type openRequest } from './jim-wire.js';

const HOST_PATH = 'native/jedit-echo-host/target/debug/jedit-echo-host';
const HOST_FLAG = '--jim';
const HOST_SHUTDOWN_MS = 2_000;
const MAX_REPLY_BYTES = 64 * 1024;
const LF = 0x0a;
type Request = ReturnType<typeof keyRequest | typeof openRequest>;

export function jimHost(file: string) {
  const identity = createHash('sha256').update(file).digest('hex');
  const authority = join(process.cwd(), '.jedit', 'jim', identity);
  const binary = process.env['JEDIT_ECHO_HOST_BIN'] ?? resolve(HOST_PATH);
  const child = spawn(binary, [HOST_FLAG], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, JEDIT_ECHO_WAL_DIR: authority },
  });
  const chunks = child.stdout[Symbol.asyncIterator]();
  const stop = () => {
    child.stdout.destroy();
    child.kill();
  };
  const close = () => {
    child.stdout.destroy();
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), HOST_SHUTDOWN_MS).unref();
    child.once('close', () => clearTimeout(timer));
  };
  child.on('error', () => child.stdout.destroy());
  child.stdin.on('error', stop);
  return {
    close,
    async exchange(request: Request, previous?: JimProjection): Promise<JimReply> {
      // Recovery replays a growing durable prefix. Its elapsed time cannot
      // distinguish a slow replay from a stalled process.
      child.stdin.write(JSON.stringify(request) + '\n');
      return decodeReply(await readReply(chunks), previous);
    },
  };
}

async function readReply(chunks: AsyncIterator<Buffer>): Promise<string> {
  let bytes = Buffer.alloc(0);
  for (;;) {
    const next = await chunks.next();
    if (next.done || bytes.length + next.value.length > MAX_REPLY_BYTES) throw new TypeError('Missing or oversized Jim reply');
    bytes = Buffer.concat([bytes, next.value]);
    const end = bytes.indexOf(LF);
    if (end < 0) continue;
    if (end + 1 !== bytes.length) throw new TypeError('Unsolicited Jim reply');
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  }
}
