import assert from "node:assert/strict";
import test from "node:test";
import { MISSING_HOST_BASIS } from "./host-basis-helpers.mjs";
import {
  fakeProductionTextSession,
  importDist,
  mockEditor,
  mockKeyBindingContext,
  mockRuntime,
  mockTitleScreenModel,
  surfaceText,
} from "./workspace-helpers.mjs";
import {
  HOST_FINGERPRINT_A,
  HOST_FINGERPRINT_B,
  commandTextCache,
  commandTextBasisRequest,
  activeCommandLine,
  commandDispatchModel,
  commandLineRenderTheme,
} from "./workspace-command-line-fixtures.mjs";

test("enter dispatches edit for missing paths as unmaterialized buffers", async () => {
  const [keyBindings, runtimeModule, viewer, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const loadedFiles = [];
  const savedFiles = [];
  const openCalls = [];
  const productionTextSession = fakeProductionTextSession({
    openBuffer: async (request) => {
      openCalls.push(request);
      return {
        kind: "opened",
        bufferId: "buffer:foo",
      };
    },
    observeWindow: async () => ({
      kind: "observed",
      observed: {
        value: {
          readingId: "reading:foo",
          lines: [{ text: "" }],
          lineCount: 1,
          cursorLine: 0,
          viewportLineCount: 24,
          truncated: false,
        },
      },
    }),
  });
  const context = mockKeyBindingContext({
    nowMs: () => 80,
    deps: {
      editorFile: {
        loadEditorFile(filePath) {
          loadedFiles.push(filePath);
          return { kind: "missing", filePath };
        },
        saveEditorFile(filePath, lines) {
          savedFiles.push({ filePath, lines });
        },
      },
      productionTextSession,
    },
  });
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: commandLineRenderTheme(),
    commandLine: activeCommandLine("edit foo.txt"),
  });

  const [pendingOpen, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  const message = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const [opened] = runtime.update(message, pendingOpen);
  const rendered = surfaceText(viewer.renderWorkspace(opened));

  assert.deepEqual(loadedFiles, ["/repo/foo.txt"]);
  assert.deepEqual(openCalls, [{
      bufferKey: "/repo/foo.txt",
      initialText: "",
      projectionPath: "/repo/foo.txt",
      atMs: 80, hostBasis: MISSING_HOST_BASIS,
  }]);
  assert.deepEqual(savedFiles, []);
  assert.equal(opened.textAuthority.kind, "opened");
  assert.equal(opened.textAuthority.materialization, "unmaterialized");
  assert.equal(opened.editor.dirty, false);
  assert.deepEqual(opened.editor.lines, [""]);
  assert.match(rendered, /\/repo\/foo\.txt/);
});

test("enter dispatches write and wq commands through production save", async () => {
  const [keyBindings, runtimeModule, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const savedFiles = [];
  const exportCalls = [];
  const checkpointCalls = [];
  const context = mockKeyBindingContext({
    nowMs: () => 88,
    deps: {
      editorFile: {
        loadEditorFile: () => ({ lines: [], readOnly: false }),
        saveEditorFile(filePath, lines) {
          savedFiles.push({ filePath, lines });
        },
      },
      productionTextSession: fakeProductionTextSession({
        exportSnapshot: async (request) => {
          exportCalls.push(request);
          return {
            kind: "exported",
            text: "alpha\nbeta",
            readingId: "reading:write",
            basisHeadId: "head:write",
          };
        },
        checkpointBuffer: async (request) => {
          checkpointCalls.push(request);
          return {
            kind: "checkpointed",
            result: { checkpointId: "checkpoint:write" },
          };
        },
      }),
    },
  });

  const [written, writeCommands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    commandDispatchModel(titleScreen, editorMode, authority, "w"),
    context,
  );
  const [wqModel, wqCommands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    commandDispatchModel(titleScreen, editorMode, authority, "x"),
    context,
  );
  assert.equal(writeCommands.length, 1);
  assert.equal(wqCommands.length, 1);
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({
      productionTextSession: context.deps.productionTextSession,
    }),
  );
  const writeExportMessage = await writeCommands[0]();
  const [writeExported, writeCheckpointCommands] = runtime.update(
    writeExportMessage,
    written,
  );
  assert.equal(writeCheckpointCommands.length, 1);
  const writeCheckpointMessage = await writeCheckpointCommands[0]();
  runtime.update(writeCheckpointMessage, writeExported);
  const wqExportMessage = await wqCommands[0]();
  const [wqExported, wqCheckpointCommands] = runtime.update(
    wqExportMessage,
    wqModel,
  );
  assert.equal(wqCheckpointCommands.length, 1);
  const wqCheckpointMessage = await wqCheckpointCommands[0]();
  runtime.update(wqCheckpointMessage, wqExported);

  assert.equal(written.commandLine.active, false);
  assert.equal(written.quitConfirmOpen, false);
  assert.equal(written.textRequestId, 1);
  assert.equal(wqModel.commandLine.active, false);
  assert.equal(wqModel.quitConfirmOpen, false);
  assert.equal(wqModel.quitAfterSaveRequestId, 1);
  assert.equal(wqModel.textRequestId, 1);
  assert.equal(wqExported.quitConfirmOpen, true);
  assert.equal(wqExported.quitAfterSaveRequestId, undefined);
  assert.deepEqual(savedFiles, [
    { filePath: "/repo/notes.md", lines: ["alpha", "beta"] },
    { filePath: "/repo/notes.md", lines: ["alpha", "beta"] },
  ]);
  assert.equal(exportCalls.length, 2);
  assert.equal(checkpointCalls.length, 2);
});

test("blocked production wq remains open with honest materialization status", async () => {
  const [keyBindings, runtimeModule, titleScreen, editorMode, authority, footerPosture] =
    await Promise.all([
      importDist("app", "workspace", "key-bindings.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("ui", "title-screen.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "workspace", "workspace-footer-posture.js"),
    ]);
  const savedFiles = [];
  const exportCalls = [];
  const checkpointCalls = [];
  const productionTextSession = fakeProductionTextSession({
    exportSnapshot: async (request) => {
      exportCalls.push(request);
      return {
        kind: "exported",
        text: "alpha\nbeta",
        readingId: "reading:wq",
        basisHeadId: "head:wq",
      };
    },
    checkpointBuffer: async (request) => {
      checkpointCalls.push(request);
      return {
        kind: "checkpointed",
        result: { checkpointId: "checkpoint:wq" },
      };
    },
  });
  const context = mockKeyBindingContext({
    nowMs: () => 89,
    deps: {
      editorFile: {
        loadEditorFile: () => ({
          lines: ["external"],
          readOnly: false,
          fingerprint: HOST_FINGERPRINT_B,
        }),
        saveEditorFile(filePath, lines) {
          savedFiles.push({ filePath, lines });
        },
      },
      productionTextSession,
    },
  });
  const baseModel = commandDispatchModel(titleScreen, editorMode, authority, "x");
  const model = {
    ...baseModel,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      hostFingerprint: HOST_FINGERPRINT_A,
      cache: commandTextCache("local draft"),
    }),
  };

  const [pendingWq, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  assert.equal(commands.length, 1);
  assert.equal(pendingWq.quitConfirmOpen, false);
  assert.equal(pendingWq.quitAfterSaveRequestId, 1);
  const exportMessage = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );
  const [blockedModel] = runtime.update(exportMessage, pendingWq);
  const footer = footerPosture.workspaceFooterTextPosture(blockedModel);

  assert.equal(exportMessage.result.kind, "obstructed");
  assert.match(exportMessage.result.issue.message, /changed on disk after open/);
  assert.deepEqual(exportCalls, [{
    bufferId: "buffer:notes",
    ...commandTextBasisRequest("local draft"),
    atMs: 89,
  }]);
  assert.deepEqual(checkpointCalls, []);
  assert.deepEqual(savedFiles, []);
  assert.equal(blockedModel.quitConfirmOpen, false);
  assert.equal(blockedModel.quitAfterSaveRequestId, undefined);
  assert.equal(blockedModel.textAuthority.dirty, true);
  assert.equal(blockedModel.textAuthority.materialization, "unmaterialized");
  assert.equal(blockedModel.editor.dirty, true);
  assert.equal(
    footer,
    "intent:idle | causal:admitted | file:unknown | git:unknown | remote:unknown",
  );
});

test("pending production intent refuses wq without local save sequencing", async () => {
  const [keyBindings, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const exportCalls = [];
  const context = mockKeyBindingContext({
    nowMs: () => 90,
    deps: {
      productionTextSession: fakeProductionTextSession({
        exportSnapshot: async (request) => {
          exportCalls.push(request);
          return {
            kind: "exported",
            text: "stale",
            readingId: "reading:stale",
            basisHeadId: "head:stale",
          };
        },
      }),
    },
  });
  const baseModel = commandDispatchModel(titleScreen, editorMode, authority, "x");
  const model = {
    ...baseModel,
    textRequestId: 4,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      pendingClientSeq: 4,
      pendingIntentStatus: authority.WorkspaceTextIntentStatuses.Predicted,
      cache: commandTextCache("stale"),
    }),
  };

  const [pendingSaveModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );

  assert.equal(pendingSaveModel.textRequestId, 4);
  assert.equal(pendingSaveModel.quitConfirmOpen, false);
  assert.equal(pendingSaveModel.quitAfterSaveRequestId, undefined);
  assert.equal(commands.length, 0);
  assert.equal(exportCalls.length, 0);
});

test("enter dispatches quit commands through the quit confirmation posture", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const inputs = ["quit", "q"];

  for (const input of inputs) {
    const [nextModel, commands] = keyBindings.updateFromKey(
      { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
      mockTitleScreenModel(titleScreen, {
        editor: mockEditor(editorMode),
        focusPane: "editor",
        commandLine: activeCommandLine(input),
      }),
      mockKeyBindingContext(),
    );

    assert.equal(nextModel.commandLine.active, false);
    assert.equal(nextModel.quitConfirmOpen, true);
    assert.deepEqual(commands, []);
  }
});

test("enter dispatches forced quit commands without confirmation", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const inputs = ["q!", "quit!"];

  for (const input of inputs) {
    const [nextModel, commands] = keyBindings.updateFromKey(
      { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
      mockTitleScreenModel(titleScreen, {
        editor: mockEditor(editorMode, { dirty: true }),
        focusPane: "editor",
        commandLine: activeCommandLine(input),
      }),
      mockKeyBindingContext(),
    );

    assert.equal(nextModel.commandLine.active, false);
    assert.equal(nextModel.quitConfirmOpen, false);
    assert.equal(commands.length, 1);
  }
});

test("enter dispatches why with a calm no-event obstruction", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    mockTitleScreenModel(titleScreen, {
      editor: mockEditor(editorMode),
      focusPane: "editor",
      commandLine: activeCommandLine("why"),
    }),
    mockKeyBindingContext(),
  );

  assert.equal(nextModel.commandLine.active, false);
  assert.equal(nextModel.inlinePanel.title, "Why");
  assert.match(
    nextModel.inlinePanel.message,
    /No meaningful command recorded yet.*jedit_why_no_meaningful_event/,
  );
  assert.equal(nextModel.inlinePanel.anchorRow, 0);
  assert.equal(nextModel.inlinePanel.anchorColumn, 0);
  assert.equal(commands.length, 0);
});

test("enter dispatches help into an anchored inline panel", async () => {
  const [keyBindings, viewer, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 96,
    rows: 20,
    editor: mockEditor(editorMode, {
      lines: ["alpha beta"],
      cursorRow: 0,
      cursorCol: 6,
    }),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: commandLineRenderTheme(),
    commandLine: activeCommandLine("help braid"),
  });

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );
  const rendered = surfaceText(viewer.renderWorkspace(nextModel));

  assert.equal(nextModel.commandLine.active, false);
  assert.equal(nextModel.inlinePanel.title, ":braid");
  assert.match(nextModel.inlinePanel.message, /Usage: :braid/);
  assert.match(rendered, /i :braid/);
  assert.match(rendered, /Usage: :braid/);
  assert.deepEqual(commands, []);

  const [cleared] = keyBindings.updateFromKey(
    { type: "key", key: "escape", ctrl: false, alt: false, shift: false },
    nextModel,
    mockKeyBindingContext(),
  );
  assert.equal(cleared.inlinePanel, undefined);
});
