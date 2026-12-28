import assert from "node:assert/strict";
import test from "node:test";
import { fileHostBasis } from "./host-basis-helpers.mjs";
import {
  fakeProductionTextSession,
  importDist,
  mockEditor,
  mockKeyBindingContext,
  mockTitleScreenModel,
  surfaceText,
} from "./workspace-helpers.mjs";
import { activeCommandLine, editEntries, commandLineRenderI18n, commandLineRenderTheme } from "./workspace-command-line-fixtures.mjs";

test("colon in normal editor mode enters command-line mode", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
  });

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: ":", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );

  assert.equal(nextModel.commandLine.active, true);
  assert.equal(nextModel.commandLine.input, "");
  assert.equal(nextModel.commandLine.cursorIndex, 0);
  assert.equal(nextModel.commandLine.anchorCursorIndex, 0);
  assert.equal(nextModel.commandLine.selectedCompletionIndex, 0);
  assert.equal(nextModel.editor.mode, editorMode.EditorModes.Normal);
  assert.deepEqual(commands, []);
});

test("colon in title browse mode enters command-line mode", async () => {
  const [keyBindings, titleScreen] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: undefined,
    focusPane: "editor",
    startupIntroComplete: true,
  });

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: ":", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );

  assert.equal(nextModel.commandLine.active, true);
  assert.equal(nextModel.commandLine.input, "");
  assert.equal(nextModel.commandLine.anchorCursorIndex, 0);
  assert.deepEqual(commands, []);
});

test("command-line mode edits printable input and backspace", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const context = mockKeyBindingContext();
  const base = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    commandLine: {
      active: true,
      input: "",
      cursorIndex: 0,
      selectedCompletionIndex: 0,
    },
  });

  const [withE] = keyBindings.updateFromKey(
    { type: "key", key: "e", ctrl: false, alt: false, shift: false },
    base,
    context,
  );
  const [withEd] = keyBindings.updateFromKey(
    { type: "key", key: "d", ctrl: false, alt: false, shift: false },
    withE,
    context,
  );
  const [withSpace] = keyBindings.updateFromKey(
    { type: "key", key: "space", ctrl: false, alt: false, shift: false },
    withEd,
    context,
  );
  const [backspaced, commands] = keyBindings.updateFromKey(
    { type: "key", key: "backspace", ctrl: false, alt: false, shift: false },
    withSpace,
    context,
  );

  assert.equal(withE.commandLine.input, "e");
  assert.equal(withE.commandLine.cursorIndex, 1);
  assert.equal(withEd.commandLine.input, "ed");
  assert.equal(withEd.commandLine.cursorIndex, 2);
  assert.equal(withSpace.commandLine.input, "ed ");
  assert.equal(withSpace.commandLine.cursorIndex, 3);
  assert.equal(backspaced.commandLine.input, "ed");
  assert.equal(backspaced.commandLine.cursorIndex, 2);
  assert.deepEqual(commands, []);
});

test("command-line mode marks unknown command fragments while typing", async () => {
  const [keyBindings, viewer, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const context = mockKeyBindingContext();
  const base = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 12,
    editor: mockEditor(editorMode),
    focusPane: "editor",
    footerVisible: true,
    i18n: commandLineRenderI18n(),
    jeditTheme: commandLineRenderTheme(),
    commandLine: activeCommandLine(""),
  });

  const [withE] = keyBindings.updateFromKey(
    { type: "key", key: "e", ctrl: false, alt: false, shift: false },
    base,
    context,
  );
  const [withEx] = keyBindings.updateFromKey(
    { type: "key", key: "x", ctrl: false, alt: false, shift: false },
    withE,
    context,
  );
  const [withExi] = keyBindings.updateFromKey(
    { type: "key", key: "i", ctrl: false, alt: false, shift: false },
    withEx,
    context,
  );
  const [withExAgain] = keyBindings.updateFromKey(
    { type: "key", key: "backspace", ctrl: false, alt: false, shift: false },
    withExi,
    context,
  );
  const [backToE] = keyBindings.updateFromKey(
    { type: "key", key: "backspace", ctrl: false, alt: false, shift: false },
    withExAgain,
    context,
  );
  const surface = viewer.renderWorkspace(withExi);
  const commandLineRow = withExi.rows - 2;
  const line = surfaceText(surface).split("\n")[commandLineRow];

  assert.equal(withE.commandLine.dispatchPosture, undefined);
  assert.equal(withEx.commandLine.dispatchPosture.kind, "invalid");
  assert.equal(withEx.commandLine.dispatchPosture.input, "ex");
  assert.equal(withExi.commandLine.dispatchPosture.kind, "invalid");
  assert.equal(withExi.commandLine.dispatchPosture.input, "exi");
  assert.equal(withExAgain.commandLine.dispatchPosture.kind, "invalid");
  assert.equal(backToE.commandLine.dispatchPosture, undefined);
  assert.match(line, /^:exi  Command not recognized; type :help for help/);
  assert.equal(surface.get(1, commandLineRow).bg, "#ff5555");
  assert.equal(surface.get(3, commandLineRow).bg, "#ff5555");
});

test("command-line mode moves the cursor and inserts at the cursor", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const context = mockKeyBindingContext();
  const base = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    commandLine: {
      active: true,
      input: "ed",
      cursorIndex: 2,
      selectedCompletionIndex: 0,
    },
  });

  const [left] = keyBindings.updateFromKey(
    { type: "key", key: "left", ctrl: false, alt: false, shift: false },
    base,
    context,
  );
  const [inserted] = keyBindings.updateFromKey(
    { type: "key", key: "i", ctrl: false, alt: false, shift: false },
    left,
    context,
  );
  const [right] = keyBindings.updateFromKey(
    { type: "key", key: "right", ctrl: false, alt: false, shift: false },
    inserted,
    context,
  );

  assert.equal(left.commandLine.cursorIndex, 1);
  assert.equal(inserted.commandLine.input, "eid");
  assert.equal(inserted.commandLine.cursorIndex, 2);
  assert.equal(right.commandLine.cursorIndex, 3);
});

test("escape cancels command-line mode without dispatching", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    commandLine: {
      active: true,
      input: "edit README.md",
      cursorIndex: 14,
      selectedCompletionIndex: 0,
    },
  });

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: "escape", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );

  assert.equal(nextModel.commandLine.active, false);
  assert.equal(nextModel.commandLine.input, "");
  assert.equal(nextModel.commandLine.cursorIndex, 0);
  assert.deepEqual(commands, []);
});

test("enter records invalid command posture for unknown commands", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    commandLine: {
      active: true,
      input: "bogus",
      cursorIndex: 5,
      selectedCompletionIndex: 0,
    },
  });

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );

  assert.equal(nextModel.commandLine.active, true);
  assert.equal(nextModel.commandLine.dispatchPosture.kind, "invalid");
  assert.equal(nextModel.commandLine.dispatchPosture.input, "bogus");
  assert.deepEqual(commands, []);
});

test("workspace render highlights invalid Vim commands with help text", async () => {
  const [viewer, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 80,
    rows: 12,
    editor: mockEditor(editorMode),
    focusPane: "editor",
    footerVisible: true,
    i18n: commandLineRenderI18n(),
    jeditTheme: commandLineRenderTheme(),
    commandLine: {
      ...activeCommandLine("foo"),
      dispatchPosture: {
        kind: "invalid",
        input: "foo",
      },
    },
  });
  const surface = viewer.renderWorkspace(model);
  const commandLineRow = model.rows - 2;
  const line = surfaceText(surface).split("\n")[commandLineRow];

  assert.match(line, /^:foo  Command not recognized; type :help for help/);
  assert.equal(surface.get(1, commandLineRow).bg, "#ff5555");
  assert.equal(surface.get(3, commandLineRow).bg, "#ff5555");
  assert.deepEqual(surface.get(6, commandLineRow).modifiers, ["dim"]);
});

test("enter dispatches edit commands through production file open", async () => {
  const [keyBindings, titleScreen, editorMode, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("ports", "file-system.js"),
  ]);
  const loadedFiles = [];
  const openCalls = [];
  const context = mockKeyBindingContext({
    nowMs: () => 77,
    deps: {
      editorFile: {
        loadEditorFile(filePath) {
          loadedFiles.push(filePath);
          return { lines: ["hello world"], readOnly: false };
        },
        saveEditorFile: () => undefined,
      },
      productionTextSession: fakeProductionTextSession({
        openBuffer: async (request) => {
          openCalls.push(request);
          return {
            kind: "opened",
            bufferId: "buffer:readme",
          };
        },
        observeWindow: async () => ({
          kind: "observed",
          observed: {
            value: {
              readingId: "reading:readme",
              lines: [{ text: "hello world" }],
              lineCount: 1,
              cursorLine: 0,
              viewportLineCount: 24,
              truncated: false,
            },
          },
        }),
      }),
    },
  });
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    entries: editEntries(fileSystem),
    commandLine: activeCommandLine("edit README.md"),
  });

  const [pendingOpen, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  const message = await commands[0]();

  assert.equal(pendingOpen.commandLine.active, false);
  assert.equal(pendingOpen.textAuthority.kind, "pending-open");
  assert.equal(pendingOpen.textAuthority.filePath, "/repo/README.md");
  assert.equal(pendingOpen.textAuthority.requestId, 1);
  assert.deepEqual(loadedFiles, ["/repo/README.md"]);
  assert.deepEqual(openCalls, [{
      bufferKey: "/repo/README.md",
      initialText: "hello world",
      projectionPath: "/repo/README.md",
      atMs: 77, hostBasis: fileHostBasis("hello world"),
  }]);
  assert.equal(message.type, "text-open-result");
  assert.equal(message.result.kind, "opened");
});

test("enter dispatches edit commands outside the cwd hierarchy", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const loadedFiles = [];
  const openCalls = [];
  const context = mockKeyBindingContext({
    nowMs: () => 79,
    deps: {
      editorFile: {
        loadEditorFile(filePath) {
          loadedFiles.push(filePath);
          return { lines: ["shared"], readOnly: false };
        },
        saveEditorFile: () => undefined,
      },
      productionTextSession: fakeProductionTextSession({
        openBuffer: async (request) => {
          openCalls.push(request);
          return {
            kind: "opened",
            bufferId: "buffer:shared",
          };
        },
        observeWindow: async () => ({
          kind: "observed",
          observed: {
            value: {
              readingId: "reading:shared",
              lines: [{ text: "shared" }],
              lineCount: 1,
              cursorLine: 0,
              viewportLineCount: 24,
              truncated: false,
            },
          },
        }),
      }),
    },
  });
  const model = mockTitleScreenModel(titleScreen, {
    cwd: "/repo/project",
    editor: mockEditor(editorMode),
    focusPane: "editor",
    commandLine: activeCommandLine("edit ../shared.md"),
  });

  const [pendingOpen, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  const message = await commands[0]();

  assert.equal(pendingOpen.commandLine.active, false);
  assert.equal(pendingOpen.textAuthority.kind, "pending-open");
  assert.equal(pendingOpen.textAuthority.filePath, "/repo/shared.md");
  assert.deepEqual(loadedFiles, ["/repo/shared.md"]);
  assert.deepEqual(openCalls, [{
      bufferKey: "/repo/shared.md",
      initialText: "shared",
      projectionPath: "/repo/shared.md",
      atMs: 79, hostBasis: fileHostBasis("shared"),
  }]);
  assert.equal(message.type, "text-open-result");
  assert.equal(message.result.kind, "opened");
});

for (const [keys, expected, column] of [
  [["backspace"], "e ", 2],
  [["left", "x"], "e x🦀", 3],
  [["left", "right", "x"], "e 🦀x", 5],
  [["left", "right", "backspace", "x"], "e x", 3],
]) {
  test("command-line filename stays intact after " + keys.join(" "), async () => {
    const { updateFromKey } = await importDist("app", "workspace", "key-bindings.js");
    const title = await importDist("ui", "title-screen.js");
    const mode = await importDist("app", "workspace", "editor", "mode.js");
    const context = mockKeyBindingContext();
    let model = mockTitleScreenModel(title, { editor: mockEditor(mode), focusPane: "editor" });
    for (const key of [":", "e", " ", "🦀", ...keys]) {
      [model] = updateFromKey({ type: "key", key, ctrl: false, alt: false, shift: false }, model, context);
    }
    assert.equal(model.commandLine.input, expected);
    assert.equal(model.commandLine.cursorIndex, column);
  });
}

test("browser paste and composition insert literal filename text at the command cursor", async () => {
  const { updateFromKey } = await importDist("app", "workspace", "key-bindings.js");
  const { CommittedText } = await importDist("app", "workspace", "committed-text.js");
  const title = await importDist("ui", "title-screen.js");
  const mode = await importDist("app", "workspace", "editor", "mode.js");
  const context = mockKeyBindingContext();
  let model = mockTitleScreenModel(title, { editor: mockEditor(mode), focusPane: "editor" });
  const press = key => ({ type: "key", key, ctrl: false, alt: false, shift: false });
  const messages = [
    press(":"), press("e"), press(" "), new CommittedText("/workspace/test🦀"), press("left"),
    new CommittedText("東京"), new CommittedText("enter"),
  ];
  for (const message of messages) [model] = updateFromKey(message, model, context);
  assert.equal(model.commandLine.active, true);
  assert.equal(model.commandLine.input, "e /workspace/test東京enter🦀");
  assert.equal(model.commandLine.cursorIndex, "e /workspace/test東京enter".length);
});
