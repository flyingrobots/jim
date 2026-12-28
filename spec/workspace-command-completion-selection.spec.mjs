import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockEditor, mockKeyBindingContext, mockTitleScreenModel, surfaceText } from "./workspace-helpers.mjs";
import { editEntries, parentEntry, directoryEntry, fileEntry, workspaceRenderTheme } from "./workspace-command-completion-fixtures.mjs";

test("command-line mode accepts edit file completions", async () => {
  const [keyBindings, titleScreen, editorMode, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("ports", "file-system.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    entries: editEntries(fileSystem),
    commandLine: {
      active: true,
      input: "edit R",
      cursorIndex: 6,
      selectedCompletionIndex: 0,
    },
  });

  const [accepted, commands] = keyBindings.updateFromKey(
    { type: "key", key: "tab", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );

  assert.equal(accepted.commandLine.input, "edit README.md");
  assert.equal(accepted.commandLine.cursorIndex, 14);
  assert.equal(accepted.commandLine.selectedCompletionIndex, 0);
  assert.equal(commands.length, 1);
});

test("command-line mode enters edit completion directories with enter", async () => {
  const [keyBindings, titleScreen, editorMode, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("ports", "file-system.js"),
  ]);
  const entriesByPath = new Map([
    [
      "/repo",
      [
        parentEntry(fileSystem, "/"),
        directoryEntry(fileSystem, "src", "/repo/src"),
        fileEntry(fileSystem, "README.md", "/repo/README.md"),
      ],
    ],
    [
      "/repo/src",
      [
        parentEntry(fileSystem, "/repo"),
        directoryEntry(fileSystem, "deep", "/repo/src/deep"),
        fileEntry(fileSystem, "index.ts", "/repo/src/index.ts"),
      ],
    ],
    [
      "/repo/src/deep",
      [
        parentEntry(fileSystem, "/repo/src"),
        fileEntry(fileSystem, "leaf.ts", "/repo/src/deep/leaf.ts"),
      ],
    ],
  ]);
  const context = mockKeyBindingContext({
    deps: {
      fileSystem: {
        loadEntries: (cwd) => entriesByPath.get(cwd) ?? [],
        describeDirectoryIssue: () => ({
          title: "directory issue",
          message: "directory issue",
        }),
        dirname: (cwd) => cwd.split("/").slice(0, -1).join("/") || "/",
        join: (...parts) => parts.join("/"),
        resolve: (...parts) => parts.join("/"),
      },
    },
  });
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    cwd: "/repo",
    entries: entriesByPath.get("/repo"),
    commandLine: {
      active: true,
      input: "edit ",
      cursorIndex: 5,
      selectedCompletionIndex: 1,
    },
  });

  const [srcModel, srcCommands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  const [srcDirectorySelected] = keyBindings.updateFromKey(
    { type: "key", key: "down", ctrl: false, alt: false, shift: false },
    srcModel,
    context,
  );
  const [deepModel, deepCommands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    srcDirectorySelected,
    context,
  );

  assert.equal(srcModel.cwd, "/repo/src");
  assert.equal(srcModel.commandLine.active, true);
  assert.equal(srcModel.commandLine.input, "edit ");
  assert.equal(srcModel.commandLine.cursorIndex, 5);
  assert.deepEqual(srcModel.entries.map((entry) => entry.name), [
    "..",
    "deep",
    "index.ts",
  ]);
  assert.deepEqual(srcCommands, []);
  assert.equal(srcDirectorySelected.commandLine.selectedCompletionIndex, 1);
  assert.equal(deepModel.cwd, "/repo/src/deep");
  assert.equal(deepModel.commandLine.active, true);
  assert.equal(deepModel.commandLine.input, "edit ");
  assert.deepEqual(deepModel.entries.map((entry) => entry.name), [
    "..",
    "leaf.ts",
  ]);
  assert.deepEqual(deepCommands, []);
});

test("workspace render paints command completions above the Vim command line", async () => {
  const [viewer, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 22,
    editor: mockEditor(editorMode, { lines: ["hello world"] }),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: workspaceRenderTheme(),
    commandLine: {
      active: true,
      input: "e",
      cursorIndex: 1,
      selectedCompletionIndex: 0,
    },
  });

  const text = surfaceText(viewer.renderWorkspace(model));

  assert.match(text, /› edit\s+cmd\s+Open a file/);
  assert.match(text, /^:e\s*$/m);
});

test("workspace render omits write completions on the title screen", async () => {
  const [viewer, titleScreen] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 18,
    editor: undefined,
    footerVisible: true,
    jeditTheme: workspaceRenderTheme(),
    commandLine: {
      active: true,
      input: "",
      cursorIndex: 0,
      selectedCompletionIndex: 0,
    },
  });

  const completionText = surfaceText(viewer.renderWorkspace(model));

  assert.match(completionText, /› edit\s+cmd\s+Open a file/);
  assert.match(completionText, /quit\s+cmd\s+Quit jedit/);
  assert.match(completionText, /ttd\s+cmd\s+Observe a causal tick/);
  assert.match(completionText, /strand\s+cmd\s+Create, switch, or lis/);
  assert.match(completionText, /braid\s+cmd\s+View, preview, or admit/);
  assert.match(completionText, /why\s+cmd\s+Explain the last meaningf/);
  assert.doesNotMatch(completionText, /write\s+cmd\s+Write the current file/);
  assert.doesNotMatch(completionText, /wq\s+cmd\s+Write and quit/);
});

test("workspace render pins command completions to the original command anchor", async () => {
  const [viewer, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 18,
    editor: mockEditor(editorMode, { lines: ["hello world"] }),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: workspaceRenderTheme(),
    commandLine: {
      active: true,
      input: "edi",
      cursorIndex: 3,
      anchorCursorIndex: 0,
      selectedCompletionIndex: 0,
    },
  });

  const surface = viewer.renderWorkspace(model);
  const completionRow = surfaceText(surface)
    .split("\n")
    .find((line) => line.includes("› edit"));

  assert.ok(completionRow);
  assert.equal(completionRow.indexOf("›"), 1);
  assert.notEqual(completionRow.indexOf("›"), 4);
});

test("workspace render paints edit file completions above the Vim command line", async () => {
  const [viewer, previewModule, titleScreen, editorMode, fileSystem] =
    await Promise.all([
      importDist("app", "workspace", "viewer.js"),
      importDist("app", "workspace", "command-completion-preview.js"),
      importDist("ui", "title-screen.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("ports", "file-system.js"),
    ]);
  const entries = editEntries(fileSystem);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 18,
    editor: mockEditor(editorMode, { lines: ["hello world"] }),
    focusPane: "editor",
    footerVisible: true,
    entries,
    jeditTheme: workspaceRenderTheme(),
    commandLine: {
      active: true,
      input: "edit R",
      cursorIndex: 6,
      selectedCompletionIndex: 0,
    },
    commandLineFilePreview: {
      identity: entries[2],
      filePath: "/repo/README.md",
      result: {
        kind: previewModule.WORKSPACE_FILE_PREVIEW_RESULT_KIND.Loaded,
        lines: ["# README", "Project notes"],
        evidencePosture: "fixture-file",
      },
    },
  });

  const lines = surfaceText(viewer.renderWorkspace(model)).split("\n");

  assert.match(lines[12], /› README\.md\s+file\s+File/);
  assert.match(lines[12], /FILE README\.md/);
  assert.match(lines[13], /Evidence: fixture-file/);
  assert.match(lines[14], /# README/);
  assert.match(lines[15], /Project notes/);
  assert.match(lines[16], /^:edit R\s*$/);
});

test("command-line file previews require matching entry identity", async () => {
  const [previewModule, fileSystem] =
    await Promise.all([
      importDist("app", "workspace", "command-completion-preview.js"),
      importDist("ports", "file-system.js"),
    ]);
  const entries = editEntries(fileSystem);
  const samePathEntries = entries.map((entry) => ({ ...entry }));

  const preview = previewModule.workspaceCommandLineCompletionPreview({
    commandLine: {
      active: true,
      input: "edit R",
      cursorIndex: 6,
      selectedCompletionIndex: 0,
    },
    entries: samePathEntries,
    filePreview: {
      identity: entries[2],
      filePath: "/repo/README.md",
      result: {
        kind: previewModule.WORKSPACE_FILE_PREVIEW_RESULT_KIND.Loaded,
        lines: ["# README"],
        evidencePosture: "fixture-file",
      },
    },
  });

  assert.equal(preview.kind, "unavailable");
  assert.deepEqual(preview.lines, ["Preview unavailable"]);
});

test("command-line file preview loads outside the render path", async () => {
  const [keyBindings, viewer, previewModule, msgModule, titleScreen, fileSystem] =
    await Promise.all([
      importDist("app", "workspace", "key-bindings.js"),
      importDist("app", "workspace", "viewer.js"),
      importDist("app", "workspace", "command-completion-preview.js"),
      importDist("app", "workspace", "msg.js"),
      importDist("ui", "title-screen.js"),
      importDist("ports", "file-system.js"),
    ]);
  const previewCalls = [];
  const context = mockKeyBindingContext({
    deps: {
      editorFile: {
        loadEditorFile(filePath) {
          previewCalls.push(filePath);
          return { lines: ["# README", "Project notes"], readOnly: false };
        },
        saveEditorFile: () => undefined,
      },
    },
  });
  const entries = editEntries(fileSystem);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 18,
    footerVisible: true,
    entries,
    jeditTheme: workspaceRenderTheme(),
    commandLine: {
      active: true,
      input: "edit ",
      cursorIndex: 5,
      selectedCompletionIndex: 0,
    },
  });

  const [pending, commands] = keyBindings.updateFromKey(
    { type: "key", key: "R", ctrl: false, alt: false, shift: false },
    model,
    context,
  );

  assert.equal(pending.commandLineFilePreviewRequest?.filePath, "/repo/README.md");
  assert.equal(pending.commandLineFilePreviewRequest?.identity, entries[2]);
  assert.equal(commands.length, 1);
  assert.deepEqual(previewCalls, []);
  viewer.renderWorkspace(pending);
  assert.deepEqual(previewCalls, []);

  const previewMessage = await commands[0]();
  assert.equal(
    previewMessage.type,
    msgModule.WorkspaceMessageTypes.CommandLineFilePreviewResult,
  );
  assert.deepEqual(previewCalls, ["/repo/README.md"]);

  const cleared = {
    ...pending,
    commandLineFilePreviewRequest: undefined,
  };
  const stale = previewModule.applyWorkspaceCommandLineFilePreviewResult(
    cleared,
    previewMessage,
  );
  assert.equal(stale.commandLineFilePreview, undefined);

  const loaded = previewModule.applyWorkspaceCommandLineFilePreviewResult(
    pending,
    previewMessage,
  );
  const lines = surfaceText(viewer.renderWorkspace(loaded)).split("\n");

  assert.match(lines[12], /FILE README\.md/);
  assert.match(lines[13], /Evidence: loaded/);
  assert.match(lines[14], /# README/);
});
