import test from "node:test";
import { fileHostBasis } from "./host-basis-helpers.mjs";
import { createNotificationState } from "@flyingrobots/bijou-tui";
import { fixtureProjectionBasis, fixtureTextWindowMaterialization, mockJeditTheme } from "./workspace-helpers.mjs";

function byteOffset(value) {
  return { kind: "utf8-byte-offset", value };
}

const HOST_FINGERPRINT_A = Object.freeze({
  algorithm: "sha256",
  digest: "host-a",
  byteLength: 6,
});

const HOST_FINGERPRINT_B = Object.freeze({
  algorithm: "sha256",
  digest: "host-b",
  byteLength: 8,
});

const EXISTING_SAVE_BLOCK_CASES = Object.freeze([
  {
    title: "disk content changed externally after open",
    observed: () => ({
      lines: ["external"],
      readOnly: false,
      fingerprint: HOST_FINGERPRINT_B,
    }),
    message: /changed on disk after open/,
  },
  {
    title: "disk file was deleted externally after open",
    observed: (filePath) => ({ kind: "missing", filePath }),
    message: /was deleted after open/,
  },
  {
    title: "path became a directory after open",
    observed: (filePath) => ({ kind: "directory", filePath }),
    message: /is a directory/,
  },
]);

function projectedViewerModel(modeModule, authority, profile, localLines) {
  return {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true, lines: localLines, cursorRow: 24, scrollRow: 24,
    }),
    jeditTheme: mockJeditTheme(),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      cache: workspaceReadingCache({
        lines: ["causal window"], startLine: 24, totalLineCount: localLines.length,
        returnedLineCount: 1, hasMoreBefore: true, hasMoreAfter: true,
      }),
    }),
  };
}

function causalLineChanges(nextHeadId) {
  return {
    kind: "available",
    source: "causal-observation",
    basisHeadId: "head:test",
    nextHeadId,
    insertedLineCount: 1,
    deletedLineCount: 0,
    tickReceiptIds: ["tick:insert", "tick:delete"],
    rewriteIds: ["rewrite:insert"],
    diffIds: ["diff:insert"],
    markers: [{
      lineNumber: 1,
      kind: "INSERTED",
      tickReceiptIds: ["tick:insert"],
      rewriteIds: ["rewrite:insert"],
      diffIds: ["diff:insert"],
    }],
    deletions: [{
      boundaryLineNumber: 1,
      deletedLineCount: 2,
      tickReceiptIds: ["tick:delete"],
      rewriteIds: ["rewrite:delete"],
      diffIds: ["diff:delete"],
    }],
    observerVersion: "jedit-causal-line-diff-v4",
  };
}

function editReadingText(index) {
  if (index === 1) {
    return "aXbc";
  }
  if (index === 2) {
    return "abc";
  }
  return "bc";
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
    // The rows shown wait behind a running highlight, so updates ask for no other.
    sourceHighlightLoading: true,
    sourceHighlightInFlightId: 1,
    sourceHighlightRequestId: 2,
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

function textBasisRequest(text) {
  const basis = testTextBasis(text);
  return { basisHeadId: basis.basisHeadId, byteRange: basis.byteRange };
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

function openedTextOutcome(bufferId, text) {
  const textBasis = {
    basisHeadId: "head:test",
    byteRange: {
      startByte: { kind: "utf8-byte-offset", value: 0 },
      endByte: { kind: "utf8-byte-offset", value: Buffer.byteLength(text, "utf8") },
    },
  };
  return { kind: "opened", bufferId, textBasis, importAnchor: { headId: textBasis.basisHeadId, hostBasis: fileHostBasis(text) } };
}

function byteOffsetAtLine(lines, targetLine) {
  let offset = 0;
  for (let line = 0; line < targetLine; line += 1) {
    offset += (lines[line] ?? "").length + 1;
  }
  return offset;
}

export {
  byteOffset,
  HOST_FINGERPRINT_A,
  HOST_FINGERPRINT_B,
  EXISTING_SAVE_BLOCK_CASES,
  projectedViewerModel,
  causalLineChanges,
  editReadingText,
  textWorkspaceModel,
  workspaceReadingCache,
  textWindowReading,
  appliedTextOutcome,
  textBasisRequest,
  testTextBasis,
  openedTextOutcome,
  byteOffsetAtLine,
};
