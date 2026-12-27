import assert from "node:assert/strict";
import test from "node:test";
import { createNotificationState } from "@flyingrobots/bijou-tui";
import {
  fixtureProjectionBasis,
  fixtureTextWindowMaterialization,
  importDist,
  mockDeps,
  mockRuntime,
} from "./workspace-helpers.mjs";

const KEY = { key: "X", ctrl: false, alt: false, shift: true };

async function harness(failures) {
  const [viewerKey, runtimeModule, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-key.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const inserts = [];
  const observed = [];
  const state = { failures };
  const session = {
    insertText: async (request) => {
      inserts.push(request);
      return appliedTextOutcome(`receipt:${inserts.length}`, "aXbc");
    },
    observeWindow: async (request) => {
      observed.push(request);
      if (state.failures > 0) {
        state.failures -= 1;
        const issue = { message: "read-back failed", level: "error", source: "command", atMs: 12 };
        return { kind: "obstructed", obstruction: { issue } };
      }
      const textBasis = { basisHeadId: request.basisHeadId, byteRange: request.byteRange };
      return {
        kind: "observed",
        observed: { value: textWindowReading({ readingId: `reading:${observed.length}`, lines: ["aXbc"], textBasis }) },
      };
    },
    observeCausalLineDiff: async (request) => ({
      kind: "causal-line-diff-observed",
      reading: {
        worldlineId: "fixture:worldline", basisHeadId: request.basisHeadId, nextHeadId: request.nextHeadId,
        insertedLineCount: 0, deletedLineCount: 0, tickReceiptIds: [], rewriteIds: [], diffIds: [],
        markers: [], deletions: [], observerVersion: "test-fixture",
      },
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession: session }));
  const model = textWorkspaceModel(modeModule, authority, profile, {
    mode: modeModule.EditorModes.Insert, lines: ["abc"], cursorCol: 1,
  });
  const press = (from) => viewerKey.updateViewerFromKey(KEY, from, mockDeps().sourceHighlighter, session);
  return { inserts, observed, state, runtime, model, press, authority };
}

async function readMessages(commands) {
  const messages = [];
  for (const command of commands) {
    const message = await command();
    if (message?.type === "text-read-result") {
      messages.push(message);
    }
  }
  return messages;
}

test("an admitted edit whose read-back fails recovers the head from its receipt", async () => {
  const h = await harness(1);
  const [pending, editCommands] = h.press(h.model);
  const [afterFailure, recovery] = h.runtime.update(await editCommands[0](), pending);
  assert.equal(afterFailure.textAuthority.lastObstruction.message, "read-back failed");
  const reads = await readMessages(recovery);
  assert.equal(reads.length, 1);
  assert.equal(h.observed.at(-1).basisHeadId, "fixture:head:receipt:1");
  const [recovered] = h.runtime.update(reads[0], afterFailure);
  const [, next] = h.press(recovered);
  await next[0]();
  assert.equal(h.inserts.length, 2);
  assert.equal(h.inserts[1].basisHeadId, "fixture:head:receipt:1");
});

test("recovery settles the admitted receipt before applying another edit", async () => {
  const h = await harness(1);
  const [pending, editCommands] = h.press(h.model);
  const [afterFailure, recovery] = h.runtime.update(await editCommands[0](), pending);
  assert.equal(afterFailure.textAuthority.lastObstruction.message, "read-back failed");
  const reads = await readMessages(recovery);
  assert.equal(reads.length, 1);
  assert.equal(h.observed.at(-1).basisHeadId, "fixture:head:receipt:1");
  const [recovered] = h.runtime.update(reads[0], afterFailure);
  assert.equal(recovered.textAuthority.dirty, true);
  assert.equal(recovered.textAuthority.lastReceiptId, "receipt:1");
  assert.equal(recovered.textAuthority.lastCausalTransition.nextHeadId, "fixture:head:receipt:1");
  assert.equal(recovered.textAuthority.blockedByClientSeq, undefined);
  const [queued, next] = h.press(recovered);
  const [again] = h.runtime.update(await next[0](), queued);
  assert.equal(again.textAuthority.cache.textBasis.basisHeadId, "fixture:head:receipt:2");
  assert.equal(again.textAuthority.lastReceiptId, "receipt:2");
  assert.equal(h.inserts.length, 2);
  assert.equal(h.inserts[1].basisHeadId, "fixture:head:receipt:1");
});

test("a reading from a different basis cannot settle the cursor or replace the displayed text", async () => {
  const h = await harness(1);
  const [pending, editCommands] = h.press(h.model);
  const [afterFailure, recovery] = h.runtime.update(await editCommands[0](), pending);
  const [retry] = await readMessages(recovery);
  const other = workspaceReadingCache({ lines: ["wrong basis"] });
  const [ignored] = h.runtime.update({ ...retry, result: { ...retry.result, cache: other } }, afterFailure);
  assert.deepEqual(ignored.editor.lines, ["abc"]);
  assert.equal(ignored.editor.cursorCol, 1);
  const [recovered] = h.runtime.update(retry, ignored);
  assert.deepEqual(recovered.editor.lines, ["aXbc"]);
  assert.equal(recovered.editor.cursorCol, 2);
});

test("a matching partial reading cannot settle a cursor against old editor text", async () => {
  const h = await harness(1);
  const [pending, commands] = h.press(h.model);
  const [waiting, recovery] = h.runtime.update(await commands[0](), pending);
  const [retry] = await readMessages(recovery);
  const cache = { ...retry.result.cache, coverage: "window", lines: ["aX"], truncated: true, hasMoreAfter: true };
  const [partial] = h.runtime.update({ ...retry, result: { ...retry.result, cache } }, waiting);
  assert.deepEqual(partial.editor.lines, ["abc"]);
  assert.equal(partial.editor.cursorCol, 1);
  assert.equal(partial.textAuthority.unobservedTextBasis.cursorAfter.column, 2);
  const [retrying, next] = h.press(partial);
  const [full] = await readMessages(next);
  const [recovered] = h.runtime.update(full, retrying);
  assert.deepEqual(recovered.editor.lines, ["aXbc"]);
  assert.equal(recovered.editor.cursorCol, 2);
  assert.equal(h.inserts.length, 1);
});

test("recovery requests the entire admission beyond the default aperture", async () => {
  const h = await harness(1);
  const [pending, commands] = h.press(h.model);
  const message = await commands[0]();
  const admission = message.result.admission;
  const extent = h.observed[0].aperture.maxBytes + 1;
  const textBasis = { ...admission.textBasis, byteRange: testTextBasis("a".repeat(extent)).byteRange };
  const result = { ...message.result, admission: { ...admission, textBasis } };
  const [waiting, recovery] = h.runtime.update({ ...message, result }, pending);
  await readMessages(recovery);
  assert.ok(h.observed.at(-1).aperture.maxBytes >= extent);
  const [, manual] = h.press(waiting);
  await readMessages(manual);
  assert.ok(h.observed.at(-1).aperture.maxBytes >= extent);
});

test("a later admitted edit whose read-back fails is not dropped as a stale obstruction", async () => {
  const h = await harness(1);
  const [pending, editCommands] = h.press(h.model);
  const failed = await editCommands[0]();
  const earlier = { message: "earlier", level: "error", source: "command", atMs: 1 };
  const obstructedFirst = {
    ...pending,
    textRequestId: pending.textRequestId + 1,
    textAuthority: h.authority.workspaceTextAuthorityWithObstruction(pending.textAuthority, 99, earlier),
  };
  const [waiting, recovery] = h.runtime.update(failed, obstructedFirst);
  const reads = await readMessages(recovery);
  assert.equal(reads.length, 1);
  assert.equal(h.observed.at(-1).basisHeadId, "fixture:head:receipt:1");
  const [recovered] = h.runtime.update(reads[0], waiting);
  assert.deepEqual(recovered.editor.lines, ["aXbc"]);
  assert.equal(recovered.editor.cursorCol, 2);
});

test("a second read-back failure still leaves the editor able to re-read before editing", async () => {
  const h = await harness(2);
  const [pending, editCommands] = h.press(h.model);
  const [afterFailure, recovery] = h.runtime.update(await editCommands[0](), pending);
  for (const message of await readMessages(recovery)) {
    h.runtime.update(message, afterFailure);
  }
  assert.equal(h.state.failures, 0);
  // The recovery read failed too; the next keystroke re-reads at the admitted head instead of editing at the old one.
  const [, reread] = h.press(afterFailure);
  assert.equal((await reread[0]()).type, "text-read-result");
  assert.equal(h.inserts.length, 1);
  assert.equal(h.observed.at(-1).basisHeadId, "fixture:head:receipt:1");
});

function textWorkspaceModel(modeModule, authority, profile, editorOverrides) {
  return {
    editor: {
      path: "/repo/notes.txt",
      lines: ["abc"],
      cursorRow: 0,
      cursorCol: 0,
      scrollRow: 0,
      scrollCol: 0,
      dirty: false,
      readOnly: false,
      mode: modeModule.EditorModes.Normal,
      ...editorOverrides,
    },
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: false, importHeadId: "head:test",
      cache: workspaceReadingCache({
        bufferId: "buffer:notes",
        readingId: "reading:initial",
        lines: ["abc"],
      }),
    }),
    textRuntimeProfile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
    textRequestId: 0,
    time: 12,
    focusPane: "editor",
    fileDrawerOpen: false,
    graftDrawerOpen: false,
    graftInfo: undefined,
    graftLoading: false,
    graftRequestId: 0,
    graftSelectedIndex: 0,
    sourceHighlight: undefined,
    sourceHighlightLoading: false,
    sourceHighlightRequestId: 0,
    columns: 80,
    rows: 24,
    viewMode: "source",
    notifications: createNotificationState(),
    notificationLoopActive: false,
    workspaceRoot: "/repo",
    cwd: "/repo",
    entries: [],
    selectedIndex: 0,
  };
}

function workspaceReadingCache(overrides = {}) {
  const lines = overrides.lines ?? ["abc"];
  const startLine = overrides.startLine ?? 0;
  const returnedLineCount = overrides.returnedLineCount ?? lines.length;
  const totalLineCount = overrides.totalLineCount ?? lines.length;
  const truncated = overrides.truncated ?? false;
  const hasMoreBefore = overrides.hasMoreBefore ?? startLine > 0;
  const hasMoreAfter = overrides.hasMoreAfter ?? startLine + returnedLineCount < totalLineCount;
  const coverage = overrides.coverage
    ?? (
      startLine === 0 &&
      hasMoreBefore !== true &&
      hasMoreAfter !== true &&
      truncated !== true &&
      returnedLineCount === totalLineCount
        ? "full"
        : "window"
    );
  const projectionText = lines.join("\n");
  const textBasis = testTextBasis(projectionText);
  const readingId = overrides.readingId ?? "reading:test";
  const projection = fixtureProjectionBasis({
    basisHeadId: textBasis.basisHeadId,
    byteRange: { startByte: 0, endByte: Buffer.byteLength(projectionText, "utf8") },
    text: projectionText,
    support: [],
  }, totalLineCount);
  return {
    bufferId: "buffer:notes",
    readingId,
    textBasis,
    projection,
    materialization: fixtureTextWindowMaterialization(projection, readingId),
    lines,
    coverage,
    lineCount: totalLineCount,
    startLine,
    returnedLineCount,
    totalLineCount,
    hasMoreBefore,
    hasMoreAfter,
    cursorLine: startLine,
    viewportLineCount: 24,
    truncated,
    ...overrides,
  };
}

function textWindowReading(options) {
  const startLine = options.startLine ?? 0;
  const lines = options.lines ?? ["abc"];
  const totalLineCount = options.totalLineCount ?? lines.length;
  const projectionText = lines.join("\n");
  const textBasis = options.textBasis ?? testTextBasis(projectionText);
  const readingId = options.readingId ?? "reading:test";
  const projection = fixtureProjectionBasis({
    basisHeadId: textBasis.basisHeadId,
    byteRange: { startByte: 0, endByte: Buffer.byteLength(projectionText, "utf8") },
    text: projectionText,
    support: [],
  }, totalLineCount);
  return {
    readingId,
    textBasis,
    projection,
    materialization: fixtureTextWindowMaterialization(projection, readingId),
    lines: lines.map((text, index) => ({
      lineNumber: startLine + index,
      startByte: byteOffsetAtLine(lines, index),
      endByte: byteOffsetAtLine(lines, index) + text.length,
      text,
    })),
    startLine,
    lineCount: lines.length,
    totalLineCount,
    hasMoreBefore: startLine > 0,
    hasMoreAfter: startLine + lines.length < totalLineCount,
    cursorLine: startLine,
    viewportLineCount: lines.length,
    truncated: false,
  };
}

function appliedTextOutcome(receiptId, text) {
  const nextHeadId = `fixture:head:${receiptId}`;
  return {
    kind: "applied",
    result: {
      receiptId,
      textBasis: { ...testTextBasis(text), basisHeadId: nextHeadId },
      causalTransition: {
        admittedTickId: `fixture:tick:${receiptId}`,
        nextHeadId,
      },
    },
  };
}

function testTextBasis(text) {
  return {
    basisHeadId: "head:test",
    byteRange: {
      startByte: { kind: "utf8-byte-offset", value: 0 },
      endByte: { kind: "utf8-byte-offset", value: Buffer.byteLength(text, "utf8") },
    },
  };
}

function byteOffsetAtLine(lines, targetLine) {
  let offset = 0;
  for (let line = 0; line < targetLine; line += 1) {
    offset += (lines[line] ?? "").length + 1;
  }
  return offset;
}
