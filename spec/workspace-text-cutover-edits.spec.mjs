import assert from "node:assert/strict";
import test from "node:test";
import { importDist, fakeProductionTextSession, mockDeps, mockKeyBindingContext, mockRuntime } from "./workspace-helpers.mjs";
import {
  byteOffset,
  testTextBasis,
  textWorkspaceModel,
  workspaceReadingCache,
  textWindowReading,
  byteOffsetAtLine,
} from "./workspace-text-cutover-fixtures.mjs";

test("bounded TextReadResult preserves dirty local editor projection", async () => {
  const [runtimeModule, modeModule, authority, profile, msgModule, results] =
    await Promise.all([
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
      importDist("app", "workspace", "msg.js"),
      importDist("app", "workspace", "workspace-text-results.js"),
    ]);
  const localLines = Array.from({ length: 50 }, (_, index) => `local ${index}`);
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      mode: modeModule.EditorModes.Insert,
      lines: localLines,
      cursorRow: 40,
      scrollRow: 24,
    }),
    textRequestId: 5,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      cache: workspaceReadingCache({ lines: localLines }),
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime());
  const [readModel] = runtime.update({
    type: msgModule.WorkspaceMessageTypes.TextReadResult,
    requestId: 5,
    result: {
      kind: results.WorkspaceTextResultKinds.Read,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      cache: workspaceReadingCache({
        readingId: "reading:bounded",
        lines: ["window 24"],
        startLine: 24,
        returnedLineCount: 1,
        totalLineCount: localLines.length,
        hasMoreBefore: true,
        hasMoreAfter: true,
      }),
    },
  }, model);

  assert.equal(readModel.textAuthority.cache.coverage, "window");
  assert.deepEqual(readModel.editor.lines, localLines);
  assert.equal(readModel.editor.cursorRow, 40);
  assert.equal(readModel.editor.dirty, true);
});

test("bounded TextEditResult preserves dirty local editor projection", async () => {
  const [runtimeModule, modeModule, authority, profile, msgModule, results] =
    await Promise.all([
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
      importDist("app", "workspace", "msg.js"),
      importDist("app", "workspace", "workspace-text-results.js"),
    ]);
  const localLines = Array.from({ length: 50 }, (_, index) => `local ${index}`);
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      mode: modeModule.EditorModes.Insert,
      lines: localLines,
      cursorRow: 39,
      cursorCol: 3,
      scrollRow: 24,
    }),
    textRequestId: 8,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      cache: workspaceReadingCache({ lines: localLines }),
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime());
  const [editModel] = runtime.update({
    type: msgModule.WorkspaceMessageTypes.TextEditResult,
    requestId: 8,
    result: {
      kind: results.WorkspaceTextResultKinds.Applied,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      receiptId: "receipt:bounded",
      textBasis: testTextBasis(localLines.join("\n")),
      cursorAfter: { row: 40, column: 1 },
      cache: workspaceReadingCache({
        readingId: "reading:bounded-edit",
        lines: ["window 24"],
        startLine: 24,
        returnedLineCount: 1,
        totalLineCount: localLines.length,
        hasMoreBefore: true,
        hasMoreAfter: true,
      }),
    },
  }, model);

  assert.equal(editModel.textAuthority.cache, model.textAuthority.cache);
  assert.deepEqual(editModel.textAuthority.unobservedTextBasis.cursorAfter, { row: 40, column: 1 });
  assert.deepEqual(editModel.editor.lines, localLines);
  assert.equal(editModel.editor.cursorRow, 39);
  assert.equal(editModel.editor.cursorCol, 3);
  assert.equal(editModel.editor.dirty, true);
});

test("TextEditResult for an inactive buffer is ignored even when request id matches", async () => {
  const [runtimeModule, modeModule, authority, profile, msgModule, results] =
    await Promise.all([
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
      importDist("app", "workspace", "msg.js"),
      importDist("app", "workspace", "workspace-text-results.js"),
    ]);
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      path: "/repo/b.txt",
      lines: ["buffer b local"],
      dirty: true,
    }),
    textRequestId: 9,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/b.txt",
      bufferId: "buffer:b",
      readOnly: false,
      dirty: true,
      cache: workspaceReadingCache({
        bufferId: "buffer:b",
        readingId: "reading:b",
        lines: ["buffer b local"],
      }),
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime());
  const [nextModel] = runtime.update({
    type: msgModule.WorkspaceMessageTypes.TextEditResult,
    requestId: 9,
    result: {
      kind: results.WorkspaceTextResultKinds.Applied,
      filePath: "/repo/a.txt",
      bufferId: "buffer:a",
      receiptId: "receipt:a",
      cache: workspaceReadingCache({
        bufferId: "buffer:a",
        readingId: "reading:a",
        lines: ["buffer a stale"],
      }),
    },
  }, model);

  assert.equal(nextModel.textAuthority.bufferId, "buffer:b");
  assert.equal(nextModel.textAuthority.lastReceiptId, undefined);
  assert.deepEqual(nextModel.editor.lines, ["buffer b local"]);
  assert.equal("echoHistory" in nextModel, false);
});

test("dependent TextEditResult stays blocked after an earlier obstruction", async () => {
  const [runtimeModule, modeModule, authority, profile, msgModule, results] =
    await Promise.all([
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
      importDist("app", "workspace", "msg.js"),
      importDist("app", "workspace", "workspace-text-results.js"),
    ]);
  const localLines = ["ab"];
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      mode: modeModule.EditorModes.Insert,
      lines: localLines,
      cursorRow: 0,
      cursorCol: 2,
    }),
    textRequestId: 2,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      pendingClientSeq: 2,
      pendingIntentStatus: authority.WorkspaceTextIntentStatuses.Predicted,
      cache: workspaceReadingCache({ lines: [""] }),
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({
    nowMs: () => 55,
  }));
  const [obstructedModel] = runtime.update({
    type: msgModule.WorkspaceMessageTypes.TextEditResult,
    requestId: 1,
    result: {
      kind: results.WorkspaceTextResultKinds.Obstructed,
      filePath: "/repo/notes.txt",
      issue: {
        message: "footprint changed",
        level: "error",
        source: "command",
        atMs: 54,
      },
    },
  }, model);
  const [blockedModel] = runtime.update({
    type: msgModule.WorkspaceMessageTypes.TextEditResult,
    requestId: 2,
    result: {
      kind: results.WorkspaceTextResultKinds.Applied,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      receiptId: "receipt:dependent",
      cursorAfter: { row: 0, column: 2 },
      cache: workspaceReadingCache({
        readingId: "reading:dependent",
        lines: ["ab"],
      }),
    },
  }, obstructedModel);

  assert.deepEqual(blockedModel.editor.lines, localLines);
  assert.equal(blockedModel.textAuthority.pendingIntentStatus, authority.WorkspaceTextIntentStatuses.Blocked);
  assert.equal(blockedModel.textAuthority.blockedByClientSeq, 1);
  assert.equal(blockedModel.textAuthority.lastReceiptId, undefined);
  assert.match(blockedModel.notifications.items.at(-1).message, /request:1/);
});

test("stale TextEditResult obstruction is ignored after a newer edit settles", async () => {
  const [runtimeModule, modeModule, authority, profile, msgModule, results] =
    await Promise.all([
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
      importDist("app", "workspace", "msg.js"),
      importDist("app", "workspace", "workspace-text-results.js"),
    ]);
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      mode: modeModule.EditorModes.Insert,
      lines: ["ab"],
      cursorRow: 0,
      cursorCol: 2,
    }),
    textRequestId: 2,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      pendingClientSeq: 2,
      pendingReceiptId: "receipt:2",
      pendingIntentStatus: authority.WorkspaceTextIntentStatuses.Admitted,
      lastReceiptId: "receipt:2",
      cache: workspaceReadingCache({ lines: ["ab"] }),
    }),
  };
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime());
  const [nextModel] = runtime.update({
    type: msgModule.WorkspaceMessageTypes.TextEditResult,
    requestId: 1,
    result: {
      kind: results.WorkspaceTextResultKinds.Obstructed,
      filePath: "/repo/notes.txt",
      issue: {
        message: "late obstruction",
        level: "error",
        source: "command",
        atMs: 60,
      },
    },
  }, model);

  assert.equal(nextModel.textAuthority.pendingIntentStatus, authority.WorkspaceTextIntentStatuses.Admitted);
  assert.equal(nextModel.textAuthority.lastObstruction, undefined);
  assert.equal(nextModel.textAuthority.blockedByClientSeq, undefined);
  assert.equal(nextModel.textAuthority.lastReceiptId, "receipt:2");
  assert.equal("echoHistory" in nextModel, false);
});

test("save is refused while a production text intent is still pending", async () => {
  const [saveKey, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "workspace-save-key.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const exportCalls = [];
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      lines: ["optimistic local"],
    }),
    textRequestId: 4,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      pendingClientSeq: 4,
      pendingIntentStatus: authority.WorkspaceTextIntentStatuses.Predicted,
      cache: workspaceReadingCache({ lines: ["base"] }),
    }),
  };
  const context = mockKeyBindingContext({
    nowMs: () => 77,
    deps: {
      productionTextSession: fakeProductionTextSession({
        exportSnapshot: async (request) => {
          exportCalls.push(request);
          return {
            kind: "exported",
            text: "base",
            readingId: "reading:base",
            basisHeadId: "head:base",
          };
        },
      }),
    },
  });

  const [pendingSaveModel, commands] = saveKey.saveWorkspace(model, context);

  assert.equal(pendingSaveModel.textRequestId, 4);
  assert.equal(pendingSaveModel.textAuthority.pendingIntentStatus, authority.WorkspaceTextIntentStatuses.Predicted);
  assert.equal(exportCalls.length, 0);
  assert.equal(commands.length, 0);
});

test("edit planning after bounded read uses the full local projection", async () => {
  const [viewerKey, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "viewer-key.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const inserts = [];
  const localLines = Array.from({ length: 50 }, (_, index) => `local ${index}`);
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      mode: modeModule.EditorModes.Insert,
      lines: localLines,
      cursorRow: 30,
      cursorCol: 0,
      scrollRow: 24,
    }),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      cache: workspaceReadingCache({
        readingId: "reading:bounded",
        lines: ["window 24"],
        startLine: 24,
        returnedLineCount: 1,
        totalLineCount: localLines.length,
        hasMoreBefore: true,
        hasMoreAfter: true,
      }),
    }),
  };
  const productionTextSession = {
    insertText: async (request) => {
      inserts.push(request);
      return { kind: "applied", result: { receiptId: "receipt:insert" } };
    },
    observeWindow: async () => ({
      kind: "observed",
      observed: {
        value: textWindowReading({
          readingId: "reading:after-insert",
          lines: ["window 24"],
          startLine: 24,
          totalLineCount: localLines.length,
        }),
      },
    }),
  };

  const [, commands] = viewerKey.updateViewerFromKey(
    { key: "Z", ctrl: false, alt: false, shift: true },
    model,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  await commands[0]();

  assert.deepEqual(inserts[0].startByte, byteOffset(byteOffsetAtLine(localLines, 30)));
  assert.equal(inserts[0].insertText, "Z");
});
