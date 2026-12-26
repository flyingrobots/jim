// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Resolves a Rust `#[path]` attribute against its actual module context
// (#527), for the Echo no-text-intrinsic gate.
import path from 'node:path';

// The plain string literal a direct `path` attribute (not `include!`) names.
// A `cfg_attr` path applies only when its predicate holds, which the scan
// cannot establish, so it is no evidence.
const PATH_ATTRIBUTE_LITERAL = /#\s*\[\s*path\s*=\s*"([^"\\\n]+)"/g;
// An inner attribute's opening `#![`; a `path` among them moves the module.
const INNER_OPEN = /\s*#\s*!\s*\[/y;
// Comments and string and char literals; their contents cannot open or close
// a block, and an attribute inside them is not an attribute.
// Block comments nest, so they are matched by hand (#614).
const LITERAL = /\/\/[^\n]*|[bc]?r(#*)"[\s\S]*?"\1|b?"(?:[^"\\]|\\[\s\S])*"|b?'(?:[^'\\\n]|\\[^\n][^'\n]*)'/y;
// A complete inline module head (everything since the previous `;`, `{` or
// `}`) right before its `{`: its attributes and name.
const INLINE_MODULE = /^\s*((?:#\s*!?\s*\[[^\]]*\]\s*)*)(?:pub\s*(?:\([^)]*\)\s*)?)?mod\s+([A-Za-z_][A-Za-z0-9_]*)\s*$/;
// The rest of a `path` attribute through the out-of-line `mod name;` it
// belongs to. A `path` attribute on an inline `mod name {}` names a
// directory, not a file.
const OUT_OF_LINE = /^[^\]]*\]\s*(?:#\s*\[[^\]]*\]\s*)*(?:pub\s*(?:\([^)]*\)\s*)?)?mod\s+[A-Za-z_][A-Za-z0-9_]*\s*;/;
// `lib.rs` and `main.rs` are crate roots only at a package's `src/`; without
// package information, any `src/lib.rs` or `src/main.rs` suffix is assumed.
const DEFAULT_ROOT = /(^|\/)src\/(?:lib|main)\.rs$/;
const OPEN = { '{': '}', '(': ')', '[': ']' };

// `text` with comment and literal contents blanked, so offsets still index `text`.
function blankLiterals(text) {
  const blank = (from, to) => text.slice(from, to).replace(/[^\n]/g, ' ');
  let out = '';
  let copied = 0;
  for (let index = 0; index < text.length;) {
    let end = -1;
    if (text.startsWith('/*', index)) {
      // An unterminated comment runs to the end of the text.
      let depth = 1;
      end = index + 2;
      while (depth > 0 && end < text.length) {
        if (text.startsWith('/*', end)) { depth += 1; end += 2; }
        else if (text.startsWith('*/', end)) { depth -= 1; end += 2; }
        else end += 1;
      }
    } else {
      LITERAL.lastIndex = index;
      if (LITERAL.exec(text) !== null) end = LITERAL.lastIndex;
    }
    if (end < 0) { index += 1; continue; }
    out += text.slice(copied, index) + blank(index, end);
    copied = end;
    index = end;
  }
  return out + text.slice(copied);
}

/**
 * The inner attributes opening the body at `start` of blanked `code`, read
 * with bracket nesting (`#![doc = concat!["a"]]`, #613), or null when one is
 * unterminated.
 */
function innerAttributes(code, start) {
  let text = '';
  for (let at = start; ;) {
    INNER_OPEN.lastIndex = at;
    if (INNER_OPEN.exec(code) === null) return text;
    let index = INNER_OPEN.lastIndex;
    for (let depth = 1; depth > 0; index += 1) {
      if (index >= code.length) return null;
      if (code[index] === '[') depth += 1;
      else if (code[index] === ']') depth -= 1;
    }
    text += code.slice(at, index);
    at = index;
  }
}

/**
 * The inline module names enclosing each offset in `offsets` (outermost
 * first), or null where the context is unknown: inside a parenthesized or
 * bracketed token body (a macro call), a block that is not a plain inline
 * module (a function or macro body, or a module whose own `path` attribute
 * moves its directory), or after unbalanced delimiters.
 */
function moduleContexts(code, offsets) {
  const stack = [];
  const contexts = new Map();
  const pending = [...offsets].sort((a, b) => a - b);
  let next = 0;
  let broken = false;
  let boundary = 0;
  const record = (limit) => {
    for (; next < pending.length && pending[next] <= limit; next += 1) {
      const known = !broken && stack.every((frame) => frame.name !== null);
      contexts.set(pending[next], known ? stack.map((frame) => frame.name) : null);
    }
  };
  for (let index = 0; index < code.length; index += 1) {
    const character = code[index];
    if (character === ';') { boundary = index + 1; continue; }
    const close = OPEN[character];
    const closing = character === '}' || character === ')' || character === ']';
    if (close === undefined && !closing) continue;
    record(index);
    if (closing) {
      if (stack.pop()?.close !== character) broken = true;
      if (character === '}') boundary = index + 1;
      continue;
    }
    let name = null;
    if (character === '{') {
      const head = INLINE_MODULE.exec(code.slice(boundary, index));
      const inner = innerAttributes(code, index + 1);
      if (head !== null && !/\bpath\b/.test(head[1]) && inner !== null && !/\bpath\b/.test(inner)) name = head[2];
      boundary = index + 1;
    }
    stack.push({ close, name });
  }
  record(Number.POSITIVE_INFINITY);
  return contexts;
}

/**
 * The `.rs` files a `#[path]` attribute on an out-of-line `mod name;`
 * anywhere in `namer` names, resolved the way Rust resolves it: outside
 * inline modules, against the namer's directory; inside them, against that
 * directory plus (for a file that is not `mod.rs` or a crate root) the file
 * stem, plus the inline module names.
 * An attribute inside a comment, a literal, a macro token body or any other
 * block, or under an inline module with its own `path`, names nothing, so the
 * file stays scanned. `isCrateRoot(namer)` tells whether the namer is a
 * crate root; the caller passes its package's real roots (`src/lib.rs`,
 * `src/main.rs` at the package root, and custom Cargo targets).
 */
export function exactPathAttributeTargets(namer, text, isCrateRoot = (file) => DEFAULT_ROOT.test(file)) {
  const code = blankLiterals(text);
  const matches = [...text.matchAll(PATH_ATTRIBUTE_LITERAL)].filter((match) => match[1].endsWith('.rs')
    && code[match.index] === '#' && OUT_OF_LINE.test(code.slice(match.index + match[0].length)));
  if (matches.length === 0) return new Set();
  const dir = path.posix.dirname(namer);
  const stem = path.posix.basename(namer, '.rs');
  const modRs = stem === 'mod' || isCrateRoot(namer);
  const contexts = moduleContexts(code, matches.map((match) => match.index));
  const targets = new Set();
  for (const match of matches) {
    const modules = contexts.get(match.index);
    if (modules === null) continue;
    const base = modules.length === 0 ? [dir] : [dir, ...(modRs ? [] : [stem]), ...modules];
    targets.add(path.posix.normalize(path.posix.join(...base, match[1])));
  }
  return targets;
}

const CLOSE = { ')': '(', ']': '[', '}': '{' };

// The index of the opener matching the closer at `end` of blanked `code`, or -1.
function openerBefore(code, end) {
  const stack = [];
  for (let index = end; index >= 0; index -= 1) {
    const character = code[index];
    if (CLOSE[character] !== undefined) stack.push(CLOSE[character]);
    else if (character === '(' || character === '[' || character === '{') {
      if (stack.pop() !== character) return -1;
      if (stack.length === 0) return index;
    }
  }
  return -1;
}

// The start of the visibility before `end` (exclusive) of blanked `code`, or `end` when there is none.
function visibilityStart(code, end) {
  let at = end;
  while (at > 0 && /\s/.test(code[at - 1])) at -= 1;
  if (code[at - 1] === ')') {
    const open = openerBefore(code, at - 1);
    if (open < 0) return -1;
    let word = open;
    while (word > 0 && /\s/.test(code[word - 1])) word -= 1;
    return code.slice(word - 3, word) === 'pub' && !/[A-Za-z0-9_]/.test(code[word - 4] ?? '') ? word - 3 : end;
  }
  return code.slice(at - 3, at) === 'pub' && !/[A-Za-z0-9_]/.test(code[at - 4] ?? '') ? at - 3 : end;
}

/**
 * The outer attributes of the `mod` keyword at `start` of `text`, read back
 * over an optional visibility with balanced delimiters and literals and
 * comments blanked; null when the text before them is not an item boundary
 * (`;`, `{`, `}`, an inner attribute, or the file start), so the caller
 * cannot tell what the declaration carries.
 */
function outerAttributes(code, start) {
  const attributes = [];
  let at = visibilityStart(code, start);
  if (at < 0) return null;
  for (;;) {
    while (at > 0 && /\s/.test(code[at - 1])) at -= 1;
    if (at === 0 || ';{}'.includes(code[at - 1])) return attributes;
    if (code[at - 1] !== ']') return null;
    const open = openerBefore(code, at - 1);
    if (open < 0) return null;
    let hash = open;
    while (hash > 0 && /\s/.test(code[hash - 1])) hash -= 1;
    if (code[hash - 1] === '!') return attributes;
    if (code[hash - 1] !== '#') return null;
    attributes.push(code.slice(hash - 1, at));
    at = hash - 1;
  }
}

// A `{` that opens a macro body: `name! {` or `macro_rules! name {`.
const MACRO_BRACE = /(?:\bmacro_rules\s*!\s*[A-Za-z_][A-Za-z0-9_]*|[A-Za-z_][A-Za-z0-9_]*\s*!)\s*$/;

/**
 * The offsets in `offsets` that sit inside macro tokens (#614): inside any
 * parentheses or brackets, or a brace body opened by `name!` or
 * `macro_rules! name`. A `;` or `mod` there belongs to the macro, not to this
 * file's items. Delimiters are tracked on blanked `code`; a stray closer
 * pops nothing.
 */
function opaqueOffsets(code, offsets) {
  const inside = new Set();
  const pending = [...offsets].sort((a, b) => a - b);
  const stack = [];
  let opaque = 0;
  let next = 0;
  for (let index = 0; index <= code.length && next < pending.length; index += 1) {
    for (; next < pending.length && pending[next] <= index; next += 1) {
      if (opaque > 0) inside.add(pending[next]);
    }
    const character = code[index];
    if (character === '(' || character === '[' || (character === '{' && MACRO_BRACE.test(code.slice(Math.max(0, index - 200), index)))) {
      stack.push(true);
      opaque += 1;
    } else if (character === '{') {
      stack.push(false);
    } else if (character === ')' || character === ']' || character === '}') {
      if (stack.pop() === true) opaque -= 1;
    }
  }
  return inside;
}

/**
 * True when `text` holds an out-of-line `mod name;` whose attributes the
 * scan can read and none of which is a `path` attribute (directly or through
 * `cfg_attr`), so it loads the default file. Unreadable attributes do not count.
 */
export function declaresDefaultModule(text, name) {
  const code = blankLiterals(text);
  const declaration = new RegExp(`(^|[^A-Za-z0-9_])mod\\s+${name}\\s*;`, 'g');
  const matches = [...code.matchAll(declaration)];
  const opaque = opaqueOffsets(code, matches.map((match) => match.index));
  for (const match of matches) {
    if (opaque.has(match.index)) continue;
    const attributes = outerAttributes(code, match.index + match[1].length);
    if (attributes !== null && !attributes.some((attribute) => /\bpath\s*=/.test(attribute))) return true;
  }
  return false;
}
