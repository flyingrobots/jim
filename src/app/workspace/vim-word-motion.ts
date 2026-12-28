import { clampUtf16Boundary, nextUtf16Boundary } from './workspace-text-position.js';
import {
  nextWordStartIndex,
  previousWordStartIndex,
  wordEndIndex,
} from './editor-editing-core.js';
import type { VimMotionName } from './vim-grammar-vocabulary.js';

const DEFAULT_STEP = 1;
const EMPTY_LENGTH = 0;
const FIRST_INDEX = 0;
const MOTION_WORD_BACKWARD: VimMotionName = 'wordBackward';
const MOTION_WORD_END: VimMotionName = 'wordEnd';
const MOTION_WORD_FORWARD: VimMotionName = 'wordForward';
const MOTION_WORD_BIG_BACKWARD: VimMotionName = 'WORDBackward';
const MOTION_WORD_BIG_END: VimMotionName = 'WORDEnd';
const MOTION_WORD_BIG_FORWARD: VimMotionName = 'WORDForward';

export function isForwardWordMotion(motion: VimMotionName): boolean {
  return motion === MOTION_WORD_FORWARD || motion === MOTION_WORD_BIG_FORWARD;
}

export function vimWordMotionDestination(
  text: string,
  startIndex: number,
  motion: VimMotionName,
  count: number,
): number | undefined {
  if (!Number.isFinite(count)) {
    return undefined;
  }
  const limit = Math.min(count, text.length + DEFAULT_STEP);
  let index = startIndex;
  for (let step = FIRST_INDEX; step < limit; step += DEFAULT_STEP) {
    const next = nextWordMotionIndex(text, index, motion);
    if (next == null || next === index) {
      return next;
    }
    index = next;
  }
  return index;
}

function nextWordMotionIndex(
  text: string,
  index: number,
  motion: VimMotionName,
): number | undefined {
  if (motion === MOTION_WORD_FORWARD) {
    return nextWordStartIndex(text, index, true);
  }
  if (motion === MOTION_WORD_BACKWARD) {
    return previousWordStartIndex(text, index);
  }
  if (motion === MOTION_WORD_END) {
    return nextEnd(text, index, wordEndIndex);
  }
  return nextBigWordMotionIndex(text, index, motion);
}

function nextBigWordMotionIndex(
  text: string,
  index: number,
  motion: VimMotionName,
): number | undefined {
  if (motion === MOTION_WORD_BIG_FORWARD) {
    return nextBigWordStartIndex(text, index);
  }
  if (motion === MOTION_WORD_BIG_BACKWARD) {
    return previousBigWordStartIndex(text, index);
  }
  if (motion === MOTION_WORD_BIG_END) {
    return nextEnd(text, index, bigWordEndIndex);
  }
  return undefined;
}

function nextEnd(text: string, index: number, findEnd: (text: string, start: number) => number): number {
  const start = nextUtf16Boundary(text, index);
  return clampUtf16Boundary(text, findEnd(text, start));
}

function nextBigWordStartIndex(text: string, index: number): number {
  if (text.length === EMPTY_LENGTH) {
    return FIRST_INDEX;
  }

  let cursor = boundedTextIndex(text, index);
  cursor = isWhitespaceTextChar(text[cursor])
    ? skipWhitespaceForward(text, cursor)
    : skipWhitespaceForward(text, skipNonWhitespaceForward(text, cursor));
  return cursor;
}

function previousBigWordStartIndex(text: string, index: number): number {
  if (text.length === EMPTY_LENGTH) {
    return FIRST_INDEX;
  }

  let cursor = boundedTextIndex(text, index);
  if (cursor === FIRST_INDEX) {
    return FIRST_INDEX;
  }

  cursor -= DEFAULT_STEP;
  while (cursor > FIRST_INDEX && isWhitespaceTextChar(text[cursor])) {
    cursor -= DEFAULT_STEP;
  }
  while (cursor > FIRST_INDEX && !isWhitespaceTextChar(text[cursor - DEFAULT_STEP])) {
    cursor -= DEFAULT_STEP;
  }
  return cursor;
}

function bigWordEndIndex(text: string, index: number): number {
  if (text.length === EMPTY_LENGTH) {
    return FIRST_INDEX;
  }

  let cursor = boundedTextIndex(text, index);
  while (cursor < text.length && isWhitespaceTextChar(text[cursor])) {
    cursor += DEFAULT_STEP;
  }
  if (cursor >= text.length) {
    return text.length - DEFAULT_STEP;
  }

  while (
    cursor < text.length - DEFAULT_STEP &&
    !isWhitespaceTextChar(text[cursor + DEFAULT_STEP])
  ) {
    cursor += DEFAULT_STEP;
  }
  return cursor;
}

function skipWhitespaceForward(text: string, start: number): number {
  let cursor = start;
  while (cursor < text.length && isWhitespaceTextChar(text[cursor])) {
    cursor += DEFAULT_STEP;
  }
  return cursor;
}

function skipNonWhitespaceForward(text: string, start: number): number {
  let cursor = start;
  while (cursor < text.length && !isWhitespaceTextChar(text[cursor])) {
    cursor += DEFAULT_STEP;
  }
  return cursor;
}

function boundedTextIndex(text: string, index: number): number {
  return Math.max(FIRST_INDEX, Math.min(index, text.length - DEFAULT_STEP));
}

function isWhitespaceTextChar(char: string | undefined): boolean {
  return char == null || /\s/.test(char);
}

// Empty rows count as a word for deletion and yank even when navigation skipped over them.
export function lastWordOperatorStep(text: string, motion: VimMotionName, start: number, count: number) {
  let cursor = start;
  let next = nextWordMotionIndex(text, cursor, motion) ?? cursor;
  const limit = Math.min(count, text.length + DEFAULT_STEP);
  for (let step = DEFAULT_STEP; step < limit && cursor < next; step += DEFAULT_STEP) {
    const blank = text.slice(cursor, next).search(/\n(?=\r?\n)/);
    if (blank >= FIRST_INDEX) {
      cursor += blank + DEFAULT_STEP;
      continue;
    }
    cursor = next;
    next = nextWordMotionIndex(text, cursor, motion) ?? cursor;
  }
  return { cursor, next };
}
