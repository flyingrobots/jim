import assert from "node:assert/strict";
import test from "node:test";
import { createSurface } from "@flyingrobots/bijou";
import { importDist, mockJeditTheme } from "./workspace-helpers.mjs";

const { renderSourceViewer, sourceViewerGutterWidth } = await importDist("ui", "source-viewer.js");
const { ensureEditorVisible } = await importDist("app", "workspace", "editor-editing.js");
const theme = mockJeditTheme();
theme.sourceRoleMap = new Map([["keyword", "keyword"]]);
theme.source = new Map([["keyword", { fg: "#ff00ff" }]]);

function paint(editor, width = 4) {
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

test("each source cell holds a scalar and highlight spans keep UTF-16 offsets", () => {
  const cells = paint(editor);
  assert.deepEqual(cells.map(cell => cell.char), ["🙂", "x", "🚀", "y"]);
  assert.equal(cells[0].bg, theme.cursor.normal.bg);
  assert.equal(cells[1].fg, "#ff00ff");
  assert.equal(cells[2].fg, theme.surface.workspace.fg);
});

test("cursor and scroll offsets inside a pair snap to its start", () => {
  const cells = paint({ ...editor, scrollCol: 1, cursorCol: 4 });
  assert.deepEqual(cells.map(cell => cell.char), ["🙂", "x", "🚀", "y"]);
  assert.equal(cells[2].bg, theme.cursor.normal.bg);
  const scrolled = paint({ ...editor, scrollCol: 2, cursorCol: 5 });
  assert.equal(scrolled[2].char, "y");
  assert.equal(scrolled[2].bg, theme.cursor.normal.bg);
});

test("horizontal scrolling fills the available cells before an insertion cursor", () => {
  const visible = ensureEditorVisible({ ...editor, cursorCol: 6, mode: "insert" }, 3, 1);
  assert.equal(visible.scrollCol, 3);
  const cells = paint(visible, 3);
  assert.deepEqual(cells.map(cell => cell.char), ["🚀", "y", " "]);
  assert.equal(cells[2].fg, theme.cursor.insert.fg);
});
