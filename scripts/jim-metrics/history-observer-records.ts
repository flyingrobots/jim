import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, realpathSync, writeFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';

export const observerDirectoryKey = 'JIM_METRICS_HISTORY_DIRECTORY';
export const observerEpochKey = 'JIM_METRICS_HISTORY_EPOCH_NS';
export const sourceText = 'aA';
export const maxRows = 319; // One opening and at most 318 physical edits.
const maxRecord = 8192;
const modeMask = 0o777;
const privateFile = 0o600;
const privateDirectory = 0o700;
export const recordNames = Object.freeze({ source: 'source', complete: 'complete', fault: 'fault' });
export const rowName = (ordinal: number) => 'exchange-' + ordinal;
export function requireObservation(condition: boolean): asserts condition {
  if (!condition) throw new RangeError('invalid history observation');
}

const digest = z.string().regex(/^[a-f0-9]{64}$/);
const time = z.int().nonnegative();
const id = z.int().positive();
const terminal = z.strictObject({ order: id, release: digest, attempt: digest, receipt: digest });
const edit = z.strictObject({ priorHead: digest, head: digest });
// The records encode the two fixed source states and three fixed register states.
export const fixtureText = z.enum([sourceText, 'AA']);
export const fixtureRegister = z.enum(['', 'a', 'A']);
export const refusalMessage = 'Jim refused the request';
const textState = z.codec(z.literal([0, 1]), fixtureText, {
  decode: i => i === 0 ? sourceText : 'AA', encode: text => text === sourceText ? 0 : 1,
});
const registerState = z.codec(z.literal([0, 1, 2]), fixtureRegister, {
  decode: i => i === 0 ? '' : i === 1 ? 'a' : 'A', encode: text => text === '' ? 0 : text === 'a' ? 1 : 2,
});
const projection = z.strictObject({
  kind: z.literal('projection'), sequence: time, basis: digest, text: textState, register: registerState,
  cursor: time, mode: z.literal('normal'), pending: z.literal(''), evidence: terminal.nullable(), edit: edit.nullable(),
});
const obstructed = z.strictObject({ kind: z.literal('obstructed'), code: z.string().regex(/^[a-z-]{1,128}$/), message: z.literal(refusalMessage) });
export const exchangeRecord = z.strictObject({
  writer: id, ordinal: id.max(maxRows), requestBasis: digest.nullable(), requestSequence: id.nullable(),
  reply: z.discriminatedUnion('kind', [projection, obstructed]),
});
export type Exchange = z.output<typeof exchangeRecord>;
export function writeExchange(records: PrivateRecords, row: Exchange) {
  records.write(rowName(row.ordinal), exchangeRecord.encode(row));
}
export const sourceRecord = z.strictObject({
  epoch: z.string().regex(/^[0-9]{1,24}$/), beginNs: time, readBeginNs: time, readEndNs: time, endNs: time,
  readBytes: z.literal(Buffer.byteLength(sourceText)), digest,
}).refine(s => s.beginNs <= s.readBeginNs && s.readBeginNs <= s.readEndNs && s.readEndNs <= s.endNs && s.beginNs < s.endNs);
export const finishRecord = z.strictObject({ writer: id, count: id.max(maxRows) });

export class PrivateRecords {
  readonly directory: string;
  private readonly identity: string;
  constructor(directory: string) {
    this.directory = directory;
    this.identity = this.identify();
  }
  private identify() {
    requireObservation(isAbsolute(this.directory) && realpathSync(this.directory) === this.directory);
    const stat = lstatSync(this.directory, { bigint: true });
    requireObservation(stat.isDirectory() && (Number(stat.mode) & modeMask) === privateDirectory && Number(stat.uid) === process.getuid?.());
    return stat.dev + '/' + stat.ino;
  }
  private path(name: string) {
    requireObservation(this.identify() === this.identity && /^[a-z0-9-]+$/.test(name));
    return join(this.directory, name);
  }
  write(name: string, value: object) {
    const bytes = JSON.stringify(value);
    requireObservation(Buffer.byteLength(bytes) <= maxRecord);
    writeFileSync(this.path(name), bytes, { flag: 'wx', mode: privateFile });
  }
  read<T>(name: string, schema: z.ZodType<T>): T {
    try {
      return this.decode(this.path(name), schema);
    } catch { throw new RangeError('missing or invalid history observation'); }
  }
  private decode<T>(path: string, schema: z.ZodType<T>): T {
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd);
      requireObservation(stat.isFile() && stat.nlink === 1 && (stat.mode & modeMask) === privateFile && stat.uid === process.getuid?.());
      requireObservation(stat.size > 0 && stat.size <= maxRecord);
      const bytes = Buffer.alloc(stat.size + 1);
      requireObservation(readSync(fd, bytes) === stat.size);
      return schema.parse(JSON.parse(bytes.toString('utf8', 0, stat.size)));
    } finally { closeSync(fd); }
  }
}
