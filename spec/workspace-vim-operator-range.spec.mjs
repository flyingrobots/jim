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

function byteOffset(value) {
  return { kind: "utf8-byte-offset", value };
}

const OPERATOR_RANGE_CASES = Object.freeze([
  {
    title: "repeated ASCII text",
    lines: ["ab ab ab"],
    cursorCol: 3,
    expectedStart: 3,
    expectedEnd: 6,
  },
  {
    title: "repeated text after a non-ASCII prefix (byte offsets differ from indexes)",
    lines: ["éé ab ab ab"],
    cursorCol: 6,
    expectedStart: 8,
    expectedEnd: 11,
  },
  {
    title: "control: unique text",
    lines: ["alpha beta"],
    cursorCol: 0,
    expectedStart: 0,
    expectedEnd: 6,
  },
]);

for (const operatorCase of OPERATOR_RANGE_CASES) {
  test(`normal mode dw preserves the operator byte range: ${operatorCase.title}`, async () => {
    const [viewerKey, runtimeModule, modeModule, authority, profile] =
      await Promise.all([
        importDist("app", "workspace", "viewer-key.js"),
        importDist("app", "workspace", "runtime.js"),
        importDist("app", "workspace", "editor", "mode.js"),
        importDist("app", "workspace", "workspace-text-authority.js"),
        importDist("app", "text-runtime-profile.js"),
      ]);
    const replacements = [];
    const productionTextSession = {
      deleteRange: async (request) => {
        replacements.push(request);
        return appliedTextOutcome("receipt:dw-range", "x");
      },
      observeWindow: async (request) => ({
        kind: "observed",
        observed: {
          value: workspaceReadingCache({ readingId: "reading:dw-range", lines: ["x"] }),
        },
      }),
    };
    const model = textWorkspaceModel(modeModule, authority, profile, {
      lines: operatorCase.lines,
      cursorCol: operatorCase.cursorCol,
    });
    const runtime = runtimeModule.createWorkspaceRuntime(
      mockRuntime({ productionTextSession }),
    );
    const press = (key, current) => viewerKey.updateViewerFromKey(
      { key, ctrl: false, alt: false, shift: false },
      current,
      mockDeps().sourceHighlighter,
      productionTextSession,
    );
    const [pending] = press("d", model);
    const [queued, commands] = press("w", pending);
    const message = await commands[0]();
    runtime.update(message, queued);

    assert.deepEqual(replacements, [
      {
        bufferId: "buffer:notes",
        basisHeadId: "head:test",
        startByte: byteOffset(operatorCase.expectedStart),
        endByte: byteOffset(operatorCase.expectedEnd),
        atMs: 12,
      },
    ]);
  });
}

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

function testTextBasis(text) {
  return {
    basisHeadId: "head:test",
    byteRange: {
      startByte: { kind: "utf8-byte-offset", value: 0 },
      endByte: { kind: "utf8-byte-offset", value: Buffer.byteLength(text, "utf8") },
    },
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
