import { clipToWidth } from '@flyingrobots/bijou';
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { jimHost } from './jim-host-process.js';
import { LEAF_BYTES, OBSTRUCTED, keyRequest, openRequest, type JimReply, type PhysicalKey } from './jim-wire.js';

const SHIFT = 1;
const CONTROL = 4;
const CTRL_C = '\x03';
const CONTROL_TO_LOWER = 0x60;
const ENABLE_PASTE_MARKERS = '\x1b[?2004h';
const DISABLE_PASTE_MARKERS = '\x1b[?2004l';
const UNSAFE = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const FAILURE = 1;
const SUCCESS = 0;
const DEFAULT_COLUMNS = 80;
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export function readImport(bytes: Buffer): string {
  if (bytes.length > LEAF_BYTES) throw new TypeError('Import exceeds one leaf');
  return UTF8.decode(bytes);
}

function importFile(file: string): string {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size > LEAF_BYTES) throw new TypeError('Expected a short file');
    const bytes = Buffer.alloc(LEAF_BYTES + 1);
    const count = readSync(fd, bytes);
    if (count !== stat.size) throw new TypeError('Incomplete import');
    return readImport(bytes.subarray(0, count));
  } finally {
    closeSync(fd);
  }
}

class TerminalInputError extends Error {}

export function normalizeKey(bytes: Buffer): PhysicalKey | null {
  const input = bytes.toString('utf8');
  if (!Buffer.from(input).equals(bytes) || [...input].length !== 1) throw new TerminalInputError('Ambiguous input');
  if (input === CTRL_C) return null;
  if (/^[\x01-\x1a]$/u.test(input)) {
    return { key: String.fromCharCode(input.charCodeAt(0) + CONTROL_TO_LOWER), modifiers: CONTROL, composing: false };
  }
  if (input.search(UNSAFE) >= 0) throw new TerminalInputError('Unsupported input');
  const shifted = /^[A-Z]$/u.test(input);
  return { key: shifted ? input.toLowerCase() : input, modifiers: shifted ? SHIFT : 0, composing: false };
}

export function renderReply(reply: JimReply, columns?: number): string {
  if (columns == null) {
    return JSON.stringify(reply).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';
  }
  const line = (text: string) => clipToWidth(text.replace(UNSAFE, '�'), columns) + '\n';
  if (reply.kind === OBSTRUCTED) return line(`${reply.code} ${reply.message}`);
  const status = `${reply.mode}  cursor ${reply.cursor}  register ${reply.register}  pending ${reply.pending}  ^C quit`;
  return line(reply.text) + line(status);
}

function display(reply: JimReply) {
  const output = process.stdout;
  output.write(renderReply(reply, output.isTTY ? output.columns || DEFAULT_COLUMNS : undefined));
}

async function deliver(host: ReturnType<typeof jimHost>, initialText: string): Promise<number> {
  let reply = await host.exchange(openRequest(initialText));
  display(reply);
  if (reply.kind === OBSTRUCTED) return FAILURE;
  for await (const bytes of process.stdin.iterator({ destroyOnReturn: false })) {
    const key = normalizeKey(bytes);
    if (key == null) break;
    reply = await host.exchange(keyRequest(reply, key), reply);
    display(reply);
    if (reply.kind === OBSTRUCTED) return FAILURE;
  }
  return SUCCESS;
}

async function runFile(file: string, initialText: string): Promise<number> {
  const host = jimHost(file);
  const raw = process.stdin.isRaw;
  try {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    if (process.stdout.isTTY) process.stdout.write(ENABLE_PASTE_MARKERS);
    return await deliver(host, initialText);
  } finally {
    host.close();
    process.stdin.pause();
    if (process.stdin.isTTY) process.stdin.setRawMode(raw);
    process.stdin.destroy();
    if (process.stdout.isTTY) process.stdout.write(DISABLE_PASTE_MARKERS);
  }
}

function fail(code: string, message: string): number {
  display({ kind: OBSTRUCTED, requestId: 0, code, message });
  return FAILURE;
}

export async function runJim(args: string[]): Promise<number> {
  const [path] = args;
  if (args.length !== 1 || !path || path.startsWith('-')) return fail('jim-usage', 'Expected one file');
  let file: string;
  let text: string;
  try {
    file = realpathSync(path);
    text = importFile(file);
  } catch {
    return fail('jim-import', 'Expected a readable UTF-8 file of at most ' + LEAF_BYTES + ' bytes');
  }
  try {
    return await runFile(file, text);
  } catch (error) {
    if (error instanceof TerminalInputError) return fail('jim-input', error.message);
    return fail('jim-host', 'No valid Jim host reply. Reopen to recover committed state.');
  }
}
