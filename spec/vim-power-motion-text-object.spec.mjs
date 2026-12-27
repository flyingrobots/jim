import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  importDist,
  mockEditor,
} from "./workspace-helpers.mjs";


test("vim motion resolver resolves counted reading-basis motions", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const editor = mockEditor(mode, {
    lines: ["alpha beta gamma", "delta echo"],
    cursorRow: 0,
    cursorCol: 0,
  });

  const countedWord = motion.resolveVimMotion({
    editor,
    motion: "wordForward",
    count: 2,
  });
  const currentLines = motion.resolveVimMotion({
    editor,
    motion: "lineCurrent",
    count: 2,
  });

  assert.equal("obstruction" in countedWord, false);
  assert.equal("obstruction" in currentLines, false);
  assert.deepEqual(countedWord.cursorAfter, { row: 0, column: 11 });
  assert.deepEqual(countedWord.target, { start: 0, end: 11 });
  assert.doesNotMatch(countedWord.basisDigest, /alpha/);
  assert.equal(currentLines.targetShape, "linewise");
  assert.deepEqual(currentLines.target, { start: 0, end: 27 });
});

test("vim file-top motion honors explicit counts", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const editor = mockEditor(mode, {
    lines: ["one", "two", "three", "four"],
    cursorRow: 3,
    cursorCol: 0,
  });

  const countedTop = motion.resolveVimMotion({
    editor,
    motion: "fileTop",
    count: 3,
  });

  assert.equal("obstruction" in countedTop, false);
  assert.deepEqual(countedTop.cursorAfter, { row: 2, column: 0 });
  assert.deepEqual(countedTop.target, { start: 8, end: 18 });
});

test("vim motion strategy classifies raw motion names at the boundary", async () => {
  const strategy = await importDist("app", "workspace", "vim-motion-strategy.js");

  assert.equal(
    strategy.vimMotionStrategy("matchingPair").kind,
    strategy.VimMotionStrategyKinds.MatchingPair,
  );
  assert.equal(
    strategy.vimMotionStrategy("nextSearch").kind,
    strategy.VimMotionStrategyKinds.Search,
  );
  assert.equal(
    strategy.vimMotionStrategy("paragraphForward").kind,
    strategy.VimMotionStrategyKinds.Paragraph,
  );
  assert.equal(
    strategy.vimMotionStrategy("sectionBackward").kind,
    strategy.VimMotionStrategyKinds.Section,
  );
  assert.equal(
    strategy.vimMotionStrategy("wordForward").kind,
    strategy.VimMotionStrategyKinds.Primitive,
  );
});

test("vim paragraph motions resolve blank-line reading-basis boundaries", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const lines = ["alpha", "beta", "", "gamma", "delta", "", "omega"];
  const editor = mockEditor(mode, {
    lines,
    cursorRow: 0,
    cursorCol: 0,
  });
  const bodyEditor = mockEditor(mode, {
    lines,
    cursorRow: 4,
    cursorCol: 2,
  });

  const next = motion.resolveVimMotion({
    editor,
    motion: "paragraphForward",
  });
  const countedNext = motion.resolveVimMotion({
    editor,
    motion: "paragraphForward",
    count: 2,
  });
  const previous = motion.resolveVimMotion({
    editor: bodyEditor,
    motion: "paragraphBackward",
  });

  assert.equal("obstruction" in next, false);
  assert.equal("obstruction" in countedNext, false);
  assert.equal("obstruction" in previous, false);
  assert.deepEqual(next.cursorAfter, { row: 3, column: 0 });
  assert.deepEqual(next.target, { start: 0, end: 12 });
  assert.equal(next.targetShape, "charwise");
  assert.match(next.basisDigest, /^vim-basis:/);
  assert.deepEqual(countedNext.cursorAfter, { row: 6, column: 0 });
  assert.deepEqual(previous.cursorAfter, { row: 3, column: 0 });
  assert.deepEqual(previous.target, { start: 12, end: 20 });
});

test("vim paragraph motions preserve EOF and current-paragraph backward boundaries", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const eofEditor = mockEditor(mode, {
    lines: ["alpha", "beta"],
    cursorRow: 0,
    cursorCol: 0,
  });
  const currentParagraphEditor = mockEditor(mode, {
    lines: ["alpha", "", "beta"],
    cursorRow: 2,
    cursorCol: 2,
  });

  const eofForward = motion.resolveVimMotion({
    editor: eofEditor,
    motion: "paragraphForward",
  });
  const currentBackward = motion.resolveVimMotion({
    editor: currentParagraphEditor,
    motion: "paragraphBackward",
  });

  assert.equal("obstruction" in eofForward, false);
  assert.equal("obstruction" in currentBackward, false);
  assert.deepEqual(eofForward.target, { start: 0, end: 10 });
  assert.deepEqual(currentBackward.cursorAfter, { row: 2, column: 0 });
  assert.deepEqual(currentBackward.target, { start: 7, end: 9 });
});

test("vim paragraph motion rejects non-paragraph motion names", async () => {
  const paragraph = await importDist("app", "workspace", "vim-paragraph-motion.js");

  assert.throws(
    () => paragraph.vimParagraphMotionDestination(
      ["alpha", "", "beta"],
      2,
      0,
      "wordForward",
      1,
    ),
    paragraph.InvalidVimParagraphMotionError,
  );
});

test("vim matching-pair motion exposes structural pair identity", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const editor = mockEditor(mode, {
    lines: ["call(alpha, [beta])"],
    cursorRow: 0,
    cursorCol: 12,
  });

  const resolved = motion.resolveVimMotion({
    editor,
    motion: "matchingPair",
  });

  assert.equal("obstruction" in resolved, false);
  assert.deepEqual(resolved.cursorAfter, { row: 0, column: 17 });
  assert.deepEqual(resolved.target, { start: 12, end: 18 });
  assert.deepEqual(resolved.structuralPair, {
    close: "]",
    closeIndex: 17,
    direction: "forward",
    open: "[",
    openIndex: 12,
    originIndex: 12,
    pairId: "vim-pair:12:17:[]",
    policy: "balanced-bracket-pair-v1",
  });
  assert.match(resolved.basisDigest, /^vim-basis:/);
});

test("vim repeat-search motions expose match identity", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const lines = ["alpha beta", "gamma beta", "beta"];
  const pattern = "beta";
  const patternDigest = motion.vimMotionBasisDigest([pattern]);
  const editor = mockEditor(mode, {
    lines,
    cursorRow: 0,
    cursorCol: 0,
    lastSearch: {
      direction: "forward",
      pattern,
      searchId: "search-1",
    },
  });
  const middleEditor = mockEditor(mode, {
    lines,
    cursorRow: 1,
    cursorCol: 6,
    lastSearch: {
      direction: "forward",
      pattern,
      searchId: "search-1",
    },
  });

  const next = motion.resolveVimMotion({
    editor,
    motion: "nextSearch",
  });
  const countedNext = motion.resolveVimMotion({
    editor,
    motion: "nextSearch",
    count: 2,
  });
  const previous = motion.resolveVimMotion({
    editor: middleEditor,
    motion: "previousSearch",
  });

  assert.equal("obstruction" in next, false);
  assert.equal("obstruction" in countedNext, false);
  assert.equal("obstruction" in previous, false);
  assert.deepEqual(next.cursorAfter, { row: 0, column: 6 });
  const expectedFirstMatchId = `vim-search-match:${patternDigest}:6:10:1`;
  assert.deepEqual(next.searchMatch, {
    direction: "forward",
    end: 10,
    matchId: expectedFirstMatchId,
    matchOrdinal: 1,
    patternDigest,
    patternKind: "literal",
    policy: "literal-wrap-v1",
    searchId: "search-1",
    start: 6,
  });
  assert.deepEqual(countedNext.cursorAfter, { row: 1, column: 6 });
  assert.equal(countedNext.searchMatch.matchOrdinal, 2);
  assert.deepEqual(previous.cursorAfter, { row: 0, column: 6 });
  assert.equal(previous.searchMatch.direction, "backward");
  assert.equal(previous.searchMatch.matchId, expectedFirstMatchId);
});

test("vim section motions report honest unsupported posture", async () => {
  const [mode, motion] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-motion-resolver.js"),
  ]);
  const editor = mockEditor(mode, {
    lines: ["section one", "section two"],
    cursorRow: 0,
    cursorCol: 0,
  });

  const forward = motion.resolveVimMotion({
    editor,
    motion: "sectionForward",
  });
  const backward = motion.resolveVimMotion({
    editor,
    motion: "sectionBackward",
  });

  assert.equal("obstruction" in forward, true);
  assert.equal("obstruction" in backward, true);
  assert.equal(forward.obstruction, "unsupported-section-motion");
  assert.equal(backward.obstruction, "unsupported-section-motion");
  assert.match(forward.basisDigest, /^vim-basis:/);
});

test("vim text object resolver targets words and delimiter interiors", async () => {
  const [mode, textObjects] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-text-object-resolver.js"),
  ]);
  const quoted = mockEditor(mode, {
    lines: ['const value = "hello world";'],
    cursorRow: 0,
    cursorCol: 16,
  });
  const paren = mockEditor(mode, {
    lines: ["call(alpha, beta)"],
    cursorRow: 0,
    cursorCol: 8,
  });

  const innerQuote = textObjects.resolveVimTextObject({
    editor: quoted,
    scope: "inner",
    target: "doubleQuote",
  });
  const aroundParen = textObjects.resolveVimTextObject({
    editor: paren,
    scope: "around",
    target: "paren",
  });

  assert.equal("obstruction" in innerQuote, false);
  assert.equal("obstruction" in aroundParen, false);
  assert.deepEqual(innerQuote.targetRange, { start: 15, end: 26 });
  assert.deepEqual(aroundParen.targetRange, { start: 4, end: 17 });
});

test("vim quoted text objects ignore escaped delimiters", async () => {
  const [mode, textObjects] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-text-object-resolver.js"),
  ]);
  const editor = mockEditor(mode, {
    lines: ['const value = "he\\"llo";'],
    cursorRow: 0,
    cursorCol: 19,
  });

  const innerQuote = textObjects.resolveVimTextObject({
    editor,
    scope: "inner",
    target: "doubleQuote",
  });

  assert.equal("obstruction" in innerQuote, false);
  assert.deepEqual(innerQuote.targetRange, { start: 15, end: 22 });
});

test("huge word counts stop at the boundary and nonfinite counts are rejected", async () => {
  await importDist("app", "workspace", "vim-word-motion.js");
  // A regression blocks the event loop, so enforce the deadline outside the process doing the motion.
  const moduleUrl = new URL("../dist/app/workspace/vim-word-motion.js", import.meta.url);
  const exercise = `
    import assert from "node:assert/strict";
    import { vimWordMotionDestination as move } from ${JSON.stringify(moduleUrl.href)};
    const count = 9_999_999_999_999;
    assert.equal(move("x", 0, "wordBackward", count), 0);
    assert.equal(move("a b c", 4, "WORDBackward", count), 0);
    assert.equal(move("a b c", 0, "wordForward", count), 5);
    assert.equal(move("a b c", 0, "WORDForward", count), 5);
    assert.equal(move("abc", 0, "wordEnd", count), 2);
    assert.equal(move("abc", 0, "WORDEnd", count), 2);
    for (const invalid of [Infinity, -Infinity, NaN]) {
      assert.equal(move("abc", 0, "wordForward", invalid), undefined);
    }
  `;
  const result = spawnSync(process.execPath, ["--input-type=module", "--eval", exercise], {
    timeout: 3000, killSignal: "SIGKILL", encoding: "utf8",
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});

for (const [name, check] of [
  ["paragraph", 'assert.equal(paragraph(["x"], 0, 0, "paragraphForward", count), 1)'],
  ["paragraph object", 'assert.equal(object({ editor, scope: "inner", target: "paragraph", count }).targetRange.end, 1)'],
  ["search", 'assert.equal(search("aaa", 0, "nextSearch", count, prior).destination, count % 3)'],
]) {
  test("large counts stay bounded for " + name, async () => {
    await importDist("app", "workspace", "vim-paragraph-motion.js");
    const root = new URL("../dist/app/workspace/", import.meta.url);
    const exercise = `
      import assert from "node:assert/strict";
      import { vimParagraphMotionDestination as paragraph } from "${root}vim-paragraph-motion.js";
      import { resolveVimTextObject as object } from "${root}vim-text-object-resolver.js";
      import { vimSearchMotionDestination as search } from "${root}vim-search-motion.js";
      const editor = { lines: ["x"], cursorRow: 0, cursorCol: 0 };
      const prior = { direction: "forward", pattern: "a" };
      const count = 9_999_999_999_998;
      ${check};
    `;
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", exercise], {
      timeout: 3000, killSignal: "SIGKILL", encoding: "utf8",
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
  });
}
