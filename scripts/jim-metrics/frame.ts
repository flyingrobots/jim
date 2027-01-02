import { Status } from './timing.ts';

// The caller's independent oracle supplies the entire rendered response, including
// its terminal line ending. Only the comparison result survives in the receipt.
export class OracleFrame {
  private offset = 0;
  private candidates: { bytes: Buffer; status: typeof Status.Complete | typeof Status.Refused }[];
  constructor(complete: Uint8Array, refused?: Uint8Array) {
    const success = Buffer.from(complete);
    if (!success.length || refused?.length === 0) throw new RangeError('empty frame');
    this.candidates = [{ bytes: success, status: Status.Complete }];
    if (refused) {
      const failure = Buffer.from(refused);
      const prefix = Math.min(success.length, failure.length);
      if (success.subarray(0, prefix).equals(failure.subarray(0, prefix))) throw new RangeError('ambiguous frame');
      this.candidates.push({ bytes: failure, status: Status.Refused });
    }
  }
  feed(part: Buffer) {
    const end = this.offset + part.length;
    this.candidates = this.candidates.filter(c => c.bytes.subarray(this.offset, end).equals(part));
    this.offset = end;
    if (!this.candidates.length) return Status.Unmatched;
    return this.candidates.find(c => c.bytes.length === end)?.status ?? null;
  }
}
