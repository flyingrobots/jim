import { fileModeFor, type FileMode } from './jim-file-mode.js';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { join, resolve } from 'node:path';
import {
  decodeRangeReply, decodeReply, rangeRequest, RANGE, OBSTRUCTED, StructuralReading, type JimProjection, type JimRangeReply,
  type JimReply, type keyRequest, type openRequest,
} from './jim-wire.js';

const HOST_PATH = 'native/jedit-echo-host/target/debug/jedit-echo-host';
const HOST_FLAG = '--jim';
const HOST_SHUTDOWN_MS = 2_000;
const MAX_REPLY_BYTES = 64 * 1024;
const LF = 0x0a;
type Request = ReturnType<typeof keyRequest | typeof openRequest>;

export function jimHost(file: string) {
  const identity = createHash('sha256').update(file).digest('hex');
  const authority = join(process.cwd(), '.jedit', 'jim', identity);
  const binary = resolve(import.meta.dirname, '..', '..', HOST_PATH);
  const child = spawn(binary, [HOST_FLAG], {
    stdio: ['pipe', 'pipe', 'ignore'],
    env: { ...process.env, JEDIT_ECHO_WAL_DIR: authority },
  });
  const chunks = child.stdout[Symbol.asyncIterator]();
  const stop = () => {
    child.stdout.destroy();
    child.kill();
  };
  const exited = new Promise<void>(done => child.once('close', () => done()));
  const close = () => {
    child.stdout.destroy();
    child.stdin.end();
    const timer = setTimeout(() => child.kill('SIGKILL'), HOST_SHUTDOWN_MS).unref();
    return exited.then(() => clearTimeout(timer));
  };
  child.on('error', () => child.stdout.destroy());
  child.stdin.on('error', stop);
  const session = jimClient(file, frame => {
    child.stdin.write(frame + '\n');
    return readReply(chunks);
  }, close);
  child.once('exit', session.close);
  return session;
}

function transport(send: (frame: string) => Promise<string>, close: () => Promise<void>) {
  let pending = Promise.resolve();
  let closed: Promise<void> | undefined;
  const shutdown = () => closed ??= close();
  function enqueue<T>(request: object, decode: (line: string) => T): Promise<T> {
    const frame = JSON.stringify(request);
    const result = pending.then(() => {
      if (closed) throw new TypeError('Closed Jim session');
      return send(frame);
    }).then(decode);
    pending = result.then(() => {}, shutdown);
    return result;
  }
  return { enqueue, shutdown };
}

// Only one frame may own stdout. A failed exchange poisons the stream
// because a late reply cannot safely be assigned to another request.
export function jimClient(file: string, send: (frame: string) => Promise<string>, close: () => Promise<void>) {
  let next = 1;
  const fileMode = fileModeFor(file);
  const queries = structuralQueries(fileMode);
  const { enqueue, shutdown } = transport(send, () => {
    queries.invalidate();
    return close();
  });
  let bufferId: string | undefined;
  return {
    close: shutdown,
    get fileMode() { return fileMode; },
    projectStructure: queries.projectStructure,
    exchange(request: Request, previous?: JimProjection): Promise<JimReply> {
      // Transport ids count all queries. The editor sequence counts only committed keys.
      const requestId = next++;
      const observed = structuredClone(previous);
      return enqueue({ ...request, requestId }, line => queries.observe(decodeReply(line, observed, requestId)));
    },
    async explainRange(view: JimProjection, start: number, end: number): Promise<JimRangeReply> {
      const observed = structuredClone(view);
      const request = rangeRequest(observed, start, end, next++);
      return enqueue(request, line => {
        const reply = decodeRangeReply(line, request, observed);
        if (reply.kind === RANGE) {
          bufferId ??= reply.bufferId;
          if (bufferId !== reply.bufferId) throw new TypeError('Foreign Jim range buffer');
        }
        return reply;
      });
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

function structuralQueries(fileMode: FileMode) {
  let latest: StructuralReading | undefined;
  let closed = false;
  function observe(reply: JimReply) {
    latest = closed || reply.kind === OBSTRUCTED ? undefined : StructuralReading.parse(reply);
    return reply;
  }
  function invalidate() {
    closed = true;
    latest = undefined;
  }
  async function projectStructure<T>(project: (input: StructuralReading, selection: FileMode) => Promise<T>) {
    const reading = latest;
    if (!reading) return { current: () => undefined };
    const value = await project(reading, fileMode);
    const result = Object.freeze({ reading, value });
    return { current: () => latest === reading ? result : undefined };
  }
  return { observe, invalidate, projectStructure };
}
