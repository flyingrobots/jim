import assert from "node:assert/strict";
import test from "node:test";
import { mockKeyBindingContext, surfaceText } from "./workspace-helpers.mjs";

const STARTUP_MODAL_OVERFLOW_ENTRY_COUNT = 10;

const STARTUP_MODAL_SCROLL_SELECTED_INDEX = 8;

const STARTUP_MODAL_SCROLLBAR_TRACK_CHAR = "│";

const STARTUP_MODAL_SCROLLBAR_THUMB_CHAR = "█";

function startupModalOverflowEntries(fileSystem) {
  return Array.from(
    { length: STARTUP_MODAL_OVERFLOW_ENTRY_COUNT },
    (_, index) => ({
      kind: fileSystem.FileEntryKinds.File,
      name: `file-${String(index).padStart(2, "0")}.md`,
      path: `/repo/file-${String(index).padStart(2, "0")}.md`,
    }),
  );
}

function startupModalScrollbarCells(surface) {
  const thumb = positionedCells(surface).find(
    ({ cell }) => cell.char === STARTUP_MODAL_SCROLLBAR_THUMB_CHAR,
  );
  if (thumb == null) {
    return [];
  }
  return positionedCells(surface).filter(
    ({ x, cell }) =>
      x === thumb.x &&
      (cell.char === STARTUP_MODAL_SCROLLBAR_TRACK_CHAR ||
        cell.char === STARTUP_MODAL_SCROLLBAR_THUMB_CHAR),
  );
}

function startupModalRowCells(surface, pattern) {
  const row = surfaceText(surface)
    .split("\n")
    .findIndex((line) => pattern.test(line));
  assert.notEqual(row, -1);
  return positionedCells(surface).filter(({ y }) => y === row);
}

function positionedCells(surface) {
  return Array.from({ length: surface.height }, (_, y) =>
    Array.from({ length: surface.width }, (_, x) => ({
      x,
      y,
      cell: surface.get(x, y),
    })),
  ).flat();
}

function startupFileDrawerAnimationContext() {
  return mockKeyBindingContext({
    createStartupFileDrawerAnimationCmd: (_from, to) => [
      () => ({ type: "startup-file-drawer-progress", value: to }),
    ],
  });
}

function activeTitleCommandLine(input) {
  return {
    active: true,
    input,
    cursorIndex: input.length,
    anchorCursorIndex: 0,
    selectedCompletionIndex: 0,
  };
}

export {
  STARTUP_MODAL_SCROLL_SELECTED_INDEX,
  STARTUP_MODAL_SCROLLBAR_THUMB_CHAR,
  startupModalOverflowEntries,
  startupModalScrollbarCells,
  startupModalRowCells,
  startupFileDrawerAnimationContext,
  activeTitleCommandLine,
};
