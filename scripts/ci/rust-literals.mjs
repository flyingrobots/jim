// SPDX-License-Identifier: Apache-2.0 OR LicenseRef-MIND-UCAL-1.0
// © James Ross Ω FLYING•ROBOTS <https://github.com/flyingrobots>
// Rust string and char literal scanning for the echo no-text-intrinsic scan.

/** `text` with every string and char literal blanked (line breaks kept): what its tokens are, not what its data says. */
export function withoutLiterals(text) {
  const out = text.split('');
  for (let index = 0; index < text.length;) {
    const end = literalEnd(text, index);
    if (end > index) {
      for (let cursor = index; cursor < end; cursor += 1) if (out[cursor] !== '\n') out[cursor] = ' ';
      index = end;
    } else index += 1;
  }
  return out.join('');
}

// The end of a string or char literal starting at `index`, or `index` if none starts there.
export function literalEnd(source, index) {
  const raw = /^[bc]?r(#*)"/.exec(source.slice(index, index + 260));
  if (raw !== null && (index === 0 || !/[A-Za-z0-9_]/.test(source[index - 1]))) {
    const close = source.indexOf(`"${raw[1]}`, index + raw[0].length);
    return close === -1 ? source.length : close + 1 + raw[1].length;
  }
  const quote = source[index];
  if (quote === '"') {
    let cursor = index + 1;
    while (cursor < source.length && source[cursor] !== quote) cursor += source[cursor] === '\\' ? 2 : 1;
    return cursor + 1;
  }
  if (quote === '\'') {
    const char = /^'(\\.[^']*|[^'\\])'/u.exec(source.slice(index, index + 16));
    if (char !== null) return index + char[0].length;
  }
  return index;
}
