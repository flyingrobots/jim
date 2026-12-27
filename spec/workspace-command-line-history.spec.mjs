import assert from "node:assert/strict";
import test from "node:test";
import {
  fakeProductionTextSession,
  importDist,
  mockEditor,
  mockKeyBindingContext,
  mockTitleScreenModel,
  surfaceText,
} from "./workspace-helpers.mjs";
import { producedRangeWhyReport as fakeProducedRangeWhyReport } from "./support/range-why-report-fixture.mjs";
import { activeCommandLine, commandLineRenderTheme } from "./workspace-command-line-fixtures.mjs";

test("help inline panels render at the cursor column when horizontally visible", async () => {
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
      lines: ["alpha beta gamma"],
      cursorRow: 0,
      cursorCol: 11,
      scrollCol: 0,
    }),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: commandLineRenderTheme(),
    commandLine: activeCommandLine("help braid"),
  });

  const [nextModel] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );
  const rows = surfaceText(viewer.renderWorkspace(nextModel)).split("\n");
  const panelRow = rows.find((row) => row.includes("│ i :braid"));
  const sourceRow = rows.find((row) => row.includes("alpha beta gamma"));

  assert.ok(panelRow != null, "expected rendered inline help panel");
  assert.ok(sourceRow != null, "expected rendered source row");
  assert.equal(
    panelRow.indexOf("│ i :braid"),
    sourceRow.indexOf("alpha beta gamma") + nextModel.inlinePanel.anchorColumn,
  );
});

test("help inline panels account for horizontal editor scroll", async () => {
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
      lines: ["0123456789abcDEF uvw"],
      cursorRow: 0,
      cursorCol: 13,
      scrollCol: 10,
    }),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: commandLineRenderTheme(),
    commandLine: activeCommandLine("help braid"),
  });

  const [nextModel] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );
  const rows = surfaceText(viewer.renderWorkspace(nextModel)).split("\n");
  const panelRow = rows.find((row) => row.includes("│ i :braid"));
  const sourceRow = rows.find((row) => row.includes("abcDEF uvw"));

  assert.ok(panelRow != null, "expected rendered inline help panel");
  assert.ok(sourceRow != null, "expected rendered scrolled source row");
  assert.equal(
    panelRow.indexOf("│ i :braid"),
    sourceRow.indexOf("abcDEF uvw") +
      nextModel.inlinePanel.anchorColumn -
      nextModel.editor.scrollCol,
  );
});

test("inline panels do not render when the anchor column is horizontally off-screen", async () => {
  const [viewer, titleScreen, editorMode, inlinePanel] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-inline-panel.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 96,
    rows: 20,
    editor: mockEditor(editorMode, {
      lines: ["0123456789abcDEF uvw"],
      cursorRow: 0,
      cursorCol: 12,
      scrollCol: 10,
    }),
    focusPane: "editor",
    footerVisible: true,
    jeditTheme: commandLineRenderTheme(),
    inlinePanel: {
      title: ":braid",
      message: "Usage: :braid",
      tone: inlinePanel.WORKSPACE_INLINE_PANEL_TONE.Info,
      anchorRow: 0,
      anchorColumn: 4,
    },
  });

  const rendered = surfaceText(viewer.renderWorkspace(model));

  assert.doesNotMatch(rendered, /i :braid/);
  assert.doesNotMatch(rendered, /Usage: :braid/);
});

test("inline panels clear when the active buffer changes at the same cursor position", async () => {
  const [inlinePanel, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "workspace-inline-panel.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      lines: ["alpha beta"],
      cursorRow: 0,
      cursorCol: 0,
    }),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/a.md",
      bufferId: "buffer:a",
      readOnly: false,
      dirty: false,
    }),
    inlinePanel: {
      title: "Why",
      message: "buffer-a explanation",
      tone: inlinePanel.WORKSPACE_INLINE_PANEL_TONE.Info,
      anchorRow: 0,
      anchorColumn: 0,
      bufferId: "buffer:a",
    },
  });
  const nextModel = {
    ...model,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/b.md",
      bufferId: "buffer:b",
      readOnly: false,
      dirty: false,
    }),
  };

  const cleared = inlinePanel.clearWorkspaceInlinePanelAfterKey(
    { type: "key", key: "a", ctrl: false, alt: false, shift: false },
    nextModel,
  );

  assert.equal(cleared.inlinePanel, undefined);
});

test("inline panels clear when opening and dismissing quit confirmation", async () => {
  const [keyBindings, titleScreen, editorMode, inlinePanel] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-inline-panel.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      lines: ["alpha beta"],
      cursorRow: 0,
      cursorCol: 0,
    }),
    focusPane: "editor",
    settingsOpen: false,
    viewMode: "source",
    inlinePanel: {
      title: "Why",
      message: "same-cursor explanation",
      tone: inlinePanel.WORKSPACE_INLINE_PANEL_TONE.Info,
      anchorRow: 0,
      anchorColumn: 0,
    },
  });

  const [opened] = keyBindings.updateFromKey(
    { type: "key", key: "q", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );
  const [dismissed] = keyBindings.updateFromKey(
    { type: "key", key: "q", ctrl: false, alt: false, shift: false },
    opened,
    mockKeyBindingContext(),
  );

  assert.equal(opened.quitConfirmOpen, true);
  assert.equal(opened.inlinePanel, undefined);
  assert.equal(dismissed.quitConfirmOpen, false);
  assert.equal(dismissed.inlinePanel, undefined);
});

test("inline panels clear when source editor no longer owns focus", async () => {
  const [inlinePanel, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "workspace-inline-panel.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      lines: ["alpha beta"],
      cursorRow: 0,
      cursorCol: 0,
    }),
    focusPane: "editor",
    settingsOpen: false,
    viewMode: "source",
    commandLine: {
      active: false,
      input: "",
      cursorIndex: 0,
      anchorCursorIndex: 0,
      selectedCompletionIndex: 0,
    },
    inlinePanel: {
      title: "Why",
      message: "same-cursor explanation",
      tone: inlinePanel.WORKSPACE_INLINE_PANEL_TONE.Info,
      anchorRow: 0,
      anchorColumn: 0,
    },
  });
  const cases = [
    { settingsOpen: true },
    { viewMode: "preview" },
    { focusPane: "files" },
    {
      commandLine: {
        active: true,
        input: "",
        cursorIndex: 0,
        anchorCursorIndex: 0,
        selectedCompletionIndex: 0,
      },
    },
  ];

  for (const overrides of cases) {
    const cleared = inlinePanel.clearWorkspaceInlinePanelAfterKey(
      { type: "key", key: "f2", ctrl: false, alt: false, shift: false },
      { ...model, ...overrides },
    );
    assert.equal(cleared.inlinePanel, undefined);
  }
});

test("enter keeps non-no-event command why obstructions on the command path", async () => {
  const [keyBindings, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const explainRangeCalls = [];
  const productionTextSession = fakeProductionTextSession({
    explainRange: async (request) => {
      explainRangeCalls.push(request);
      return {
        kind: "range-explained",
        report: fakeProducedRangeWhyReport(request.range),
      };
    },
  });

  const [nextModel, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    mockTitleScreenModel(titleScreen, {
      editor: mockEditor(editorMode, {
        lines: ["alpha Jim"],
        cursorRow: 0,
        cursorCol: 7,
        lastVimEdit: {
          keys: ["d"],
          description: "operator:delete:",
          replayPolicy: "resolve-current-basis",
        },
      }),
      focusPane: "editor",
      textAuthority: authority.openedWorkspaceTextAuthority({
        profile: "echoHosted",
        filePath: "/repo/notes.md",
        bufferId: "text-buffer:0",
        readOnly: false,
        dirty: true,
      }),
      commandLine: activeCommandLine("why"),
    }),
    mockKeyBindingContext({ deps: { productionTextSession } }),
  );

  assert.equal(nextModel.commandLine.active, false);
  assert.equal(nextModel.inlinePanel.title, "Why");
  assert.match(nextModel.inlinePanel.message, /jedit_command_event_invalid_syntax/);
  assert.doesNotMatch(nextModel.inlinePanel.message, /ropeDiff/);
  assert.deepEqual(explainRangeCalls, []);
  assert.equal(commands.length, 0);
});

test("enter dispatches why for the last meaningful Vim command", async () => {
  const [keyBindings, titleScreen, editorMode, editing, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "editor-editing.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const editor = mockEditor(editorMode, {
    lines: ["alpha beta"],
    cursorRow: 0,
    cursorCol: 0,
  });
  const pending = editing.updateNormalMode(editor, { key: "d" }, 80, 24);
  const deleted = editing.updateNormalMode(pending, { key: "w" }, 80, 24);

  const [nextModel] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    mockTitleScreenModel(titleScreen, {
      editor: deleted,
      focusPane: "editor",
      textAuthority: authority.openedWorkspaceTextAuthority({
        profile: "echoHosted",
        filePath: "/repo/notes.md",
        bufferId: "buffer:notes",
        readOnly: false,
        dirty: true,
        lastReceiptId: "receipt:dw",
      }),
      commandLine: activeCommandLine("Why"),
    }),
    mockKeyBindingContext(),
  );
  const message = nextModel.inlinePanel.message;

  assert.equal(nextModel.commandLine.active, false);
  assert.match(message, /command: dw/);
  assert.match(message, /family: operatorMotion/);
  assert.match(message, /operator: delete/);
  assert.match(message, /motion: wordForward/);
  assert.match(message, /target: motion charwise 0\.\.6/);
  assert.match(message, /register: char delete 0\.\.6/);
  assert.match(message, /receipt: receipt:dw/);
  assert.match(message, /summary: dw delete motion 0\.\.6 receipt receipt:dw/);
});
