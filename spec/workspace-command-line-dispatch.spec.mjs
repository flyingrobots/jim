import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockEditor, mockKeyBindingContext, mockTitleScreenModel } from "./workspace-helpers.mjs";
import { activeCommandLine } from "./workspace-command-line-fixtures.mjs";

test("command provenance does not synthesize targets from stale registers", async () => {
  const [editorMode, authority, provenance] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "workspace", "command-provenance.js"),
  ]);
  const editor = mockEditor(editorMode, {
    register: {
      kind: "char",
      text: "alpha",
      source: {
        basisDigest: "basis:yank",
        operation: "yank",
        rangeStart: 0,
        rangeEnd: 5,
      },
    },
    lastVimEdit: {
      keys: ["p"],
      description: "put:putAfter:",
      replayPolicy: "resolve-current-basis",
      sourceBasisDigest: "basis:put",
    },
  });

  const event = provenance.createJeditCommandEvent({
    editor,
    repeat: editor.lastVimEdit,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      lastReceiptId: "receipt:put",
    }),
  });

  assert.equal(event.kind, "vim");
  assert.equal(event.target, undefined);
  assert.match(event.summary, /target unavailable/);
});

test("production normal edits keep Vim state and proposal provenance without mutating text", async () => {
  const [keyBindings, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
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
    focusPane: "editor",
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "buffer:notes", cache: { textBasis: { basisHeadId: "head:test" } },
      readOnly: false,
      dirty: false,
    }),
  });
  const context = mockKeyBindingContext();
  const [pending] = keyBindings.updateFromKey(
    { type: "key", key: "d", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  const [queued, commands] = keyBindings.updateFromKey(
    { type: "key", key: "w", ctrl: false, alt: false, shift: false },
    pending,
    context,
  );

  assert.equal(queued.editor.lastVimEdit, undefined);
  assert.equal(queued.editor.register, undefined);
  assert.deepEqual(queued.textAuthority.pendingVimState.lastVimEdit.keys, ["d", "w"]);
  assert.equal(queued.textAuthority.pendingCommandEvent.requestId, queued.textRequestId);
  assert.equal(queued.textAuthority.pendingCommandEvent.event.command, "dw");
  assert.deepEqual(queued.textAuthority.pendingCommandEvent.event.keys, ["d", "w"]);
  assert.equal(queued.textAuthority.lastCommandEvent.requestId, queued.textRequestId);
  assert.match(queued.textAuthority.lastCommandEvent.summary, /dw delete motion 0\.\.6 receipt pending/);
  assert.equal(queued.textAuthority.pendingVimState.register.kind, "char");
  assert.equal(queued.textAuthority.pendingVimState.register.text, "alpha ");
  assert.deepEqual(queued.editor.lines, ["alpha beta"]);
  assert.equal(commands.length, 1);
});

test("forced quit commands are valid command-line input without visible completions", async () => {
  const [completion, validation] = await Promise.all([
    importDist("app", "workspace", "command-completion.js"),
    importDist("app", "workspace", "command-line-validation.js"),
  ]);

  assert.equal(
    validation.commandLineInputInvalid(activeCommandLine("q!")),
    false,
  );
  assert.equal(
    validation.commandLineInputInvalid(activeCommandLine("quit!")),
    false,
  );
  assert.deepEqual(
    completion.workspaceCommandCompletionItems({
      input: "q!",
      cursorIndex: 2,
    }),
    [],
  );
});

test("colon does not enter command mode while higher-priority overlays own focus", async () => {
  const [keyBindings, titleScreen, editorMode] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
  ]);
  const overlays = [
    mockTitleScreenModel(titleScreen, {
      editor: mockEditor(editorMode),
      focusPane: "editor",
      quitConfirmOpen: true,
    }),
    mockTitleScreenModel(titleScreen, {
      editor: mockEditor(editorMode),
      focusPane: "editor",
      settingsOpen: true,
    }),
    mockTitleScreenModel(titleScreen, {
      editor: undefined,
      focusPane: "editor",
      startupIntroComplete: true,
      startupFileModalOpen: true,
    }),
  ];

  for (const model of overlays) {
    const [nextModel] = keyBindings.updateFromKey(
      { type: "key", key: ":", ctrl: false, alt: false, shift: false },
      model,
      mockKeyBindingContext(),
    );

    assert.equal(nextModel.commandLine.active, false);
  }
});
