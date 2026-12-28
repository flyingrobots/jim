import assert from "node:assert/strict";
import test from "node:test";
import { createSurface } from "@flyingrobots/bijou";
import { importDist, mockJeditTheme } from "./workspace-helpers.mjs";

const { renderSourceViewer, sourceViewerGutterWidth } = await importDist("ui", "source-viewer.js");
const { ensureEditorVisible } = await importDist("app", "workspace", "editor-editing.js");
const theme = mockJeditTheme();
theme.sourceRoleMap = new Map([["keyword", "keyword"]]);
theme.source = new Map([["keyword", { fg: "#ff00ff" }]]);

function paint(editor, width = 6) {
  const gutter = sourceViewerGutterWidth(1);
  const viewport = { width: width + gutter, height: 1 };
  const surface = createSurface(viewport.width, viewport.height);
  const range = { start: { row: 0, column: 2 }, end: { row: 0, column: 3 } };
  renderSourceViewer(surface, editor, { spans: [{ role: "keyword", range }] }, {
    theme, viewport, leftPad: 0, topPad: 0,
  });
  return Array.from({ length: width }, (_, index) => surface.get(gutter + index, 0));
}

const editor = { lines: ["🙂x🚀y"], cursorCol: 0, cursorRow: 0, scrollRow: 0, scrollCol: 0, mode: "normal" };

test("wide source glyphs reserve continuation cells and highlight spans keep UTF-16 offsets", () => {
  const cells = paint(editor);
  assert.deepEqual(cells.map(cell => cell.char), ["🙂", "", "x", "🚀", "", "y"]);
  assert.equal(cells[0].bg, theme.cursor.normal.bg);
  assert.equal(cells[2].fg, "#ff00ff");
  assert.equal(cells[3].fg, theme.surface.workspace.fg);
});

test("cursor and scroll offsets inside a pair snap to its start", () => {
  const cells = paint({ ...editor, scrollCol: 1, cursorCol: 4 });
  assert.deepEqual(cells.map(cell => cell.char), ["🙂", "", "x", "🚀", "", "y"]);
  assert.equal(cells[3].bg, theme.cursor.normal.bg);
  const scrolled = paint({ ...editor, scrollCol: 2, cursorCol: 5 });
  assert.equal(scrolled[3].char, "y");
  assert.equal(scrolled[3].bg, theme.cursor.normal.bg);
});

test("horizontal scrolling fills the available cells before an insertion cursor", () => {
  const visible = ensureEditorVisible({ ...editor, cursorCol: 6, mode: "insert" }, 4, 1);
  assert.equal(visible.scrollCol, 3);
  const cells = paint(visible, 4);
  assert.deepEqual(cells.map(cell => cell.char), ["🚀", "", "y", " "]);
  assert.equal(cells[3].fg, theme.cursor.insert.fg);
});

for (const [glyph, width] of [["界", 2], ["🙂", 2], ["é", 1], ["👩‍💻", 2], ["𐐨", 1]]) {
  test("cursor and cells match terminal width for " + glyph, async () => {
    const { sourceCellOffset } = await importDist("ui", "source-window.js");
    const line = glyph + "x";
    const cells = paint({ ...editor, lines: [line], cursorCol: glyph.length });
    assert.equal(sourceCellOffset(line, 0, glyph.length), width);
    assert.equal(cells[0].char, glyph);
    if (width === 2) assert.equal(cells[1].char, "");
    assert.equal(cells[width].char, "x");
    assert.equal(cells[width].bg, theme.cursor.normal.bg);
    const onGlyph = paint({ ...editor, lines: [line] });
    assert.equal(onGlyph[width - 1].bg, theme.cursor.normal.bg);
  });
}

test("a wide cursor scrolls fully into view and clipped glyphs leave a space", () => {
  const state = { ...editor, lines: ["a界b"], cursorCol: 1 };
  assert.deepEqual(paint(state, 2).map(cell => cell.char), ["a", " "]);
  const visible = ensureEditorVisible(state, 2, 1);
  assert.equal(visible.scrollCol, 1);
  assert.deepEqual(paint(visible, 2).map(cell => cell.char), ["界", ""]);
  const next = ensureEditorVisible({ ...visible, cursorCol: 2 }, 2, 1);
  assert.equal(next.scrollCol, 2);
  assert.equal(paint(next, 2)[0].char, "b");
});

test("horizontal scrolling keeps combined glyphs intact and leaves one cell for a tab", () => {
  const state = { ...editor, lines: ["👩‍💻\tx"], cursorCol: 6 };
  const visible = ensureEditorVisible(state, 4, 1);
  assert.equal(visible.scrollCol, 0);
  const cells = paint(visible, 4);
  assert.deepEqual(cells.map(cell => cell.char), ["👩‍💻", "", " ", "x"]);
  assert.equal(cells[3].bg, theme.cursor.normal.bg);
});
