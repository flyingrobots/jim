import { paintPrefix, type FileMode } from './jim-file-mode.js';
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

const TEXT_AUTHORITY = 'graph rope';
const DOT = '.';
const KEY_REFUSAL = 'key-obstructed';
const RESOLVED = 'resolved';
const BLOCKED = 'blocked';
const ERASE = 'erase';
const TOGGLE = 'toggle-case';
const MISSING_SOURCE = 'missing-source';
const EMPTY_BUFFER = 'empty-buffer';
const UNRESOLVED = 'target-unresolved';
type View = Extract<JimReply, { kind: 'projection' }>;

function refusal(view: View, code: string): string {
  if (code !== KEY_REFUSAL) return code;
  if (!view.evidence) return MISSING_SOURCE;
  return view.text.length === 0 ? EMPTY_BUFFER : UNRESOLVED;
}

function describeSource(view: View) {
  const prior = view.evidence;
  if (prior?.edit.second) return { basis: view.basis, sourceReceipt: null, intent: null };
  const sourceReceipt = prior?.repeat?.receipt ?? prior?.receipt ?? null;
  const intent = prior && (prior.edit.resultEnd === prior.edit.start ? ERASE : TOGGLE);
  return { basis: view.basis, sourceReceipt, intent };
}

// Describe the two span shapes admitted by this release after settlement.
// A refusal has no new receipt and cannot disclose a private Edict check.
function explainDot(view: View, result: JimReply) {
  const prior = view.evidence;
  const source = describeSource(view);
  if (result.kind === OBSTRUCTED) {
    return { ...source, outcome: BLOCKED, target: null, reason: refusal(view, result.code) };
  }
  const proof = result.evidence;
  if (!prior || !proof?.repeat || proof.repeat.receipt !== source.sourceReceipt ||
      proof.edit.resultEnd !== prior.edit.resultEnd) throw new TypeError('Inconsistent repeat evidence');
  const target = { start: proof.edit.start, end: proof.edit.priorEnd };
  return { ...source, outcome: RESOLVED, target };
}

type Explanation = ReturnType<typeof explainDot>;
type DisplayReply = JimReply & { why?: Explanation };

function summary(why: Explanation): string {
  const label = why.intent ? 'Repeat ' + why.intent : 'Repeat';
  const detail = why.target ? `at bytes [${why.target.start},${why.target.end})` : why.reason;
  return `${label} ${why.outcome} ${detail}  basis ${why.basis}`;
}

export function renderReply(reply: DisplayReply, columns?: number, selection?: FileMode): string {
  if (columns == null) {
    return JSON.stringify(reply).replace(/[^\x20-\x7e]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')) + '\n';
  }
  const line = (text: string) => clipToWidth(text.replace(UNSAFE, '�'), columns) + '\n';
  const why = reply.why ? line(summary(reply.why)) : '';
  if (reply.kind === OBSTRUCTED) return line(`${reply.code} ${reply.message}`) + why;
  const status = `${reply.mode}  ${TEXT_AUTHORITY}  cursor ${reply.cursor}  register ${reply.register}  pending ${reply.pending}  ^C quit`;
  return paintPrefix(line(reply.text), selection) + line(status) + why + macroLine(reply, line);
}

function macroLine(reply: View, line: (text: string) => string): string {
  const report = reply.script;
  if (!report) return '';
  const summary = line('Macro ' + report.register + '  ' + report.recorded.length + ' recorded  ' + report.applied + ' applied');
  const stop = report.obstructed;
  return stop ? summary + line('stopped at entry ' + stop.entry + ' ' + stop.reason) : summary;
}

function display(reply: DisplayReply, selection?: FileMode) {
  const output = process.stdout;
  output.write(renderReply(reply, output.isTTY ? output.columns || DEFAULT_COLUMNS : undefined, selection));
}

type Session = ReturnType<typeof jimHost>;

async function deliver(host: Session, initialText: string, input: ReadableStreamDefaultReader<Buffer>): Promise<number> {
  let reply = await host.exchange(openRequest(initialText));
  display(reply, host.fileMode);
  if (reply.kind === OBSTRUCTED) return FAILURE;
  for (;;) {
    const { value: bytes, done } = await input.read();
    if (done) break;
    const key = normalizeKey(bytes);
    if (key == null) break;
    const previous: View = reply;
    reply = await host.exchange(keyRequest(previous, key), previous);
    display(key.key === DOT ? { ...reply, why: explainDot(previous, reply) } : reply, host.fileMode);
    if (reply.kind === OBSTRUCTED) return FAILURE;
  }
  return SUCCESS;
}

// Keep listening while recovery or an edit is in flight. Buffer at most
// one chunk so typeahead cannot turn into an unbounded command queue.
async function listen(host: Session, initialText: string): Promise<number> {
  const interrupt = Promise.withResolvers<number>();
  const stream = new ReadableStream<Buffer>({
    start(controller) {
      process.stdin.on('data', (bytes: Buffer) => {
        if (bytes.includes(CTRL_C)) interrupt.resolve(SUCCESS);
        else if (controller.desiredSize) controller.enqueue(bytes);
        else interrupt.reject(new TerminalInputError('Ambiguous input'));
      });
      process.stdin.once('end', () => controller.close());
      process.stdin.once('error', interrupt.reject);
    },
  });
  const input = stream.getReader();
  try {
    return await Promise.race([deliver(host, initialText, input), interrupt.promise]);
  } finally {
    await input.cancel();
  }
}

async function runFile(file: string, initialText: string): Promise<number> {
  const host = jimHost(file);
  const raw = process.stdin.isRaw;
  try {
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    if (process.stdout.isTTY) process.stdout.write(ENABLE_PASTE_MARKERS);
    return await listen(host, initialText);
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
