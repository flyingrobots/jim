import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';

type ReportBytes = AsyncIterable<Uint8Array> | Iterable<Uint8Array>;

async function* decode(chunks: ReportBytes) {
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  for await (const chunk of chunks) yield decoder.decode(chunk, { stream: true });
  yield decoder.decode();
}

export function reportLines(chunks: ReportBytes) {
  return createInterface({ input: Readable.from(decode(chunks)), crlfDelay: Infinity });
}
