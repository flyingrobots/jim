// Echo fenced_realm/wal.rs, Command::encode and Wal::publish.
export const walFormat = Object.freeze({
  pin: '60bc1f2e37bf5db40111622dd5666c53329574e5', magic: 'EORLM001', hash: 32, header: 40,
  genesisImage: 72, proposal: 1, fields: 85, framing: 117, maxImage: 64 * 1024 ** 2,
  realmOffset: 1, epochOffset: 33, attemptOffset: 41, parentOffset: 73, lengthOffset: 81,
});

export interface MetadataFile {
  bytes: number;
  read(position: number, length: number): Buffer;
}
export interface MetadataSource {
  existingBytes(): number | null;
  visit<T>(inspect: (file: MetadataFile) => T): T;
}
export class LedgerError extends Error {
  constructor(reason: string) { super('history ledger: ' + reason); }
}
export function requireLedger(condition: boolean, reason: string): asserts condition {
  if (!condition) throw new LedgerError(reason);
}
function read(file: MetadataFile, position: number, length: number) {
  requireLedger(position >= 0 && position + length <= file.bytes && length <= walFormat.fields, 'out-of-bounds metadata');
  const bytes = file.read(position, length);
  requireLedger(bytes.length === length, 'short metadata');
  return bytes;
}
export function imageMetadata(file: MetadataFile) {
  const format = walFormat;
  requireLedger(Number.isSafeInteger(file.bytes) && file.bytes >= format.genesisImage && file.bytes <= format.maxImage, 'image length');
  const header = read(file, 0, format.header);
  requireLedger(header.subarray(0, format.magic.length).equals(Buffer.from(format.magic)), 'format identifier');
  const end = file.bytes - format.hash;
  return { genesis: header.subarray(format.magic.length).toString('hex'), end };
}
export const stamp = (file: MetadataFile, offset: number) => read(file, offset, walFormat.hash).toString('hex');
export function proposalMetadata(file: MetadataFile, offset: number, parent: number, expectedEnd: number) {
  const f = walFormat;
  requireLedger(expectedEnd > offset + f.framing && read(file, offset, 1)[0] === f.proposal, 'unexpected command or length');
  const fields = read(file, offset, f.fields);
  requireLedger(fields.readBigUInt64BE(f.epochOffset) === 0n, 'unexpected command or fence');
  requireLedger(fields.readBigUInt64BE(f.parentOffset) === BigInt(parent), 'proposal parent');
  const invocationBytes = fields.readUInt32BE(f.lengthOffset);
  const next = offset + invocationBytes + f.framing;
  requireLedger(invocationBytes > 0 && next === expectedEnd && next <= file.bytes - f.hash, 'proposal length');
  return { realm: fields.subarray(f.realmOffset, f.epochOffset).toString('hex'),
    attempt: fields.subarray(f.attemptOffset, f.parentOffset).toString('hex'), invocationBytes,
    recordId: stamp(file, next - f.hash), next, evaluatedActions: Number(fields.readBigUInt64BE(f.parentOffset)) + 1 };
}
