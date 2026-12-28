import { graphemeClusterWidth } from '@flyingrobots/bijou';

const FIRST = 0;
const SPACE = ' ';
export const SOURCE_CONTINUATION = '';
const TAB = '\t';
const ASCII_LIMIT = 128;
const CONTEXT = 16;
const SEGMENTS = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

// Segment local context, growing only for a cluster touching the slice boundary.
// Passing a whole multi-megabyte source line to Intl would copy it on each motion.
function clusterAt(text: string, offset: number) {
  let radius = CONTEXT;
  for (;;) {
    const from = Math.max(FIRST, offset - radius);
    const to = Math.min(text.length, offset + radius);
    const part = SEGMENTS.segment(text.slice(from, to)).containing(offset - from);
    if (!part) return { start: offset, char: SPACE };
    const start = from + part.index;
    if ((from === FIRST || start > from) && (to === text.length || start + part.segment.length < to)) {
      return { start, char: part.segment };
    }
    radius += radius;
  }
}

export function sourceGlyphAt(text: string, offset: number) {
  if (offset >= text.length) return { start: offset, char: SPACE, width: 1 };
  const simple = text.charCodeAt(offset) < ASCII_LIMIT && !(text.charCodeAt(offset + 1) >= ASCII_LIMIT);
  const { start, char } = simple ? { start: offset, char: text.charAt(offset) } : clusterAt(text, offset);
  const width = simple ? 1 : graphemeClusterWidth(char);
  return { start, char: char === TAB ? SPACE : char, width };
}

export function* sourceCells(text: string, offset: number, width: number) {
  let next = offset;
  let remaining = width;
  while (remaining > FIRST) {
    const glyph = sourceGlyphAt(text, next);
    next = glyph.start + glyph.char.length;
    if (glyph.width === FIRST) continue;
    if (glyph.width > remaining) {
      yield { char: SPACE, start: glyph.start };
      break;
    }
    yield glyph;
    for (let cell = 1; cell < glyph.width; cell += 1) {
      yield { char: SOURCE_CONTINUATION, start: glyph.start };
    }
    remaining -= glyph.width;
  }
}

export function sourceCellOffset(text: string, scrollCol: number, column: number): number {
  const start = sourceGlyphAt(text, scrollCol).start;
  const end = sourceGlyphAt(text, column).start;
  if (end < start) return -sourceCellOffset(text, end, start);
  let cells = FIRST;
  for (let index = start; index < end;) {
    const glyph = sourceGlyphAt(text, index);
    cells += glyph.width;
    index += glyph.char.length;
  }
  return cells;
}

export function leftmostVisibleOffset(line: string, end: number, width: number): number {
  const cursor = sourceGlyphAt(line, end);
  let start = cursor.start;
  let remaining = width - Math.max(1, cursor.width);
  while (start > FIRST && remaining > FIRST) {
    const previous = sourceGlyphAt(line, start - 1);
    if (previous.width > remaining) break;
    remaining -= previous.width;
    start = previous.start;
  }
  return start;
}
