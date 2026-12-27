import assert from "node:assert/strict";
import test from "node:test";
import { importDist } from "./workspace-helpers.mjs";
import { textWindowReading } from "./workspace-text-cutover-fixtures.mjs";

const { computeLines } = await importDist("adapters", "web", "web-text-window.js");
const { readingCache, WorkspaceTextProjectionError } = await importDist(
  "app", "workspace", "workspace-text-observed-reading.js",
);
const { materializeWorkspaceTextReadingCache } = await importDist(
  "app", "workspace", "workspace-text-reading-cache.js",
);
const { byteOffsetForTextPosition } = await importDist("app", "workspace", "workspace-text-position.js");

function webReading(text) {
  const bytes = new TextEncoder().encode(text);
  return {
    ...textWindowReading({ lines: text.split("\n") }),
    lines: computeLines(bytes, 0, bytes.length),
  };
}

test("web CRLF readings preserve raw bytes and UTF-8 positions after each terminator", () => {
  for (const text of ["abc\r\ndef\r\n", "é\r\nβ\nabc\rdef\r\nlast", "é\r"]) {
    const reading = webReading(text);
    const cache = readingCache("buffer:notes", reading);
    assert.equal(cache.projection.text, text);
    assert.equal(materializeWorkspaceTextReadingCache(cache), text);
    for (const { lineNumber, startByte } of reading.lines) {
      assert.equal(byteOffsetForTextPosition(cache.lines, { row: lineNumber, column: 0 }).value, startByte);
    }
  }
});

test("CRLF reconciliation rejects missing records and stripped embedded carriage returns", () => {
  const reading = webReading("abc\r\nd\ref\r\n");
  for (const lines of [reading.lines.slice(0, 2), [reading.lines[0], { text: "def" }, reading.lines[2]]]) {
    assert.throws(() => readingCache("buffer:notes", { ...reading, lines }), WorkspaceTextProjectionError);
  }
});
