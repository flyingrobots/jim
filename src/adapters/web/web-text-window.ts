import { EchoRefusalIssuers } from '../../ports/echo-receipt-log.js';
import {
  EchoTextHostOutcomeKinds,
  type EchoTextHostWindowLine,
} from '../../ports/echo-text-contract-host.js';

export const encoder = new TextEncoder();
// Keep a U+FEFF wherever it sits so decoded text always matches its byte range;
// native decodes with `String::from_utf8`, which never strips one.
export const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

/**
 * Lines of the window [startByte, endByte), as native `window_lines` reports
 * them: split the window text after each newline, number lines from the
 * zero-based buffer-relative index of the first one, report absolute byte
 * offsets with the line terminator (`\n`, then one `\r`) excluded, and end
 * with an empty line when the window is empty or ends in a newline.
 */
export function computeLines(bytes: Uint8Array, startByte: number, endByte: number): readonly EchoTextHostWindowLine[] {
  let lineNumber = 0;
  for (let i = 0; i < startByte; i += 1) if (bytes[i] === NEWLINE) lineNumber += 1;
  const out: EchoTextHostWindowLine[] = [];
  let segmentStart = startByte;
  while (segmentStart < endByte) {
    let newline = segmentStart;
    while (newline < endByte && bytes[newline] !== NEWLINE) newline += 1;
    const contentEnd = withoutCarriageReturn(bytes, segmentStart, newline);
    out.push({
      lineNumber,
      startByte: segmentStart,
      endByte: contentEnd,
      text: decoder.decode(bytes.subarray(segmentStart, contentEnd)),
    });
    lineNumber += 1;
    segmentStart = newline + 1;
  }
  return endsWithEmptyLine(bytes, startByte, endByte) ? [...out, { lineNumber, startByte: endByte, endByte, text: '' }] : out;
}

const CARRIAGE_RETURN = 0x0d;

function endsWithEmptyLine(bytes: Uint8Array, start: number, end: number): boolean {
  return end === start || bytes[end - 1] === NEWLINE;
}

function withoutCarriageReturn(bytes: Uint8Array, start: number, end: number): number {
  return end > start && bytes[end - 1] === CARRIAGE_RETURN ? end - 1 : end;
}
const NEWLINE = 0x0a;

export function isCharBoundary(bytes: Uint8Array, offset: number): boolean {
  if (offset <= 0 || offset >= bytes.length) return true;
  return ((bytes[offset] ?? 0) & 0xc0) !== 0x80;
}

/**
 * Native `read_window` refuses an inverted or over-long range, and a start
 * inside a character only when the size-bounded window is nonempty; an empty
 * window is valid at any offset.
 */
export function windowRefusal(bytes: Uint8Array, startByte: number, endByte: number, boundedEnd: number) {
  const outOfRange = startByte < 0 || startByte > endByte || endByte > bytes.length;
  if (!outOfRange && (boundedEnd <= startByte || isCharBoundary(bytes, startByte))) return undefined;
  return {
    kind: EchoTextHostOutcomeKinds.Obstructed,
    issuer: EchoRefusalIssuers.Host,
    code: 'invalid-request',
    message: outOfRange
      ? `window ${startByte}..${endByte} exceeds ${bytes.length} bytes`
      : 'window range splits a UTF-8 code point',
  } as const;
}

