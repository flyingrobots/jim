import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockEditor, mockKeyBindingContext, mockTitleScreenModel } from "./workspace-helpers.mjs";
import { editEntries } from "./workspace-command-completion-fixtures.mjs";

test("workspace command completion provider matches Vim command names and aliases", async () => {
  const completion = await importDist("app", "workspace", "command-completion.js");

  const empty = completion.workspaceCommandCompletionItems({
    input: "",
    cursorIndex: 0,
  });
  const writeQuery = completion.workspaceCommandCompletionItems({
    input: "w",
    cursorIndex: 1,
  });
  const quitAlias = completion.workspaceCommandCompletionItems({
    input: "q",
    cursorIndex: 1,
  });
  const whyQuery = completion.workspaceCommandCompletionItems({
    input: "why",
    cursorIndex: 3,
  });

  assert.deepEqual(
    empty.map((item) => item.label),
    ["edit", "write", "quit", "wq", "ttd", "strand", "braid", "why", "help", "about", "docs", "github", "receipts", "try-stale", "try-unknown"],
  );
  assert.deepEqual(
    writeQuery.map((item) => item.label),
    ["write", "wq", "why"],
  );
  assert.deepEqual(
    quitAlias.map((item) => item.label),
    ["quit"],
  );
  assert.deepEqual(
    whyQuery.map((item) => [item.label, item.detail]),
    [["why", "Explain the last meaningful command"]],
  );
  assert.deepEqual(writeQuery[0].replacement, {
    start: 0,
    end: 1,
    text: "write",
  });
});

test("workspace command completion provider hides file commands with no open file", async () => {
  const completion = await importDist("app", "workspace", "command-completion.js");

  const titleScreenItems = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "",
      cursorIndex: 0,
    },
    entries: [],
    hasOpenFile: false,
  });
  const writeQuery = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "w",
      cursorIndex: 1,
    },
    entries: [],
    hasOpenFile: false,
  });

  assert.deepEqual(
    titleScreenItems.map((item) => item.label),
    ["edit", "quit", "ttd", "strand", "braid", "why", "help", "about", "docs", "github", "receipts"],
  );
  assert.deepEqual(
    writeQuery.map((item) => item.label),
    ["why"],
  );
});

test("workspace command completion provider localizes command copy", async () => {
  const completion = await importDist("app", "workspace", "command-completion.js");
  const requestedKeys = [];
  const i18n = {
    t(path) {
      requestedKeys.push(path);
      return `copy:${path}`;
    },
  };

  const items = completion.workspaceCommandCompletionItems(
    {
      input: "w",
      cursorIndex: 1,
    },
    i18n,
  );

  assert.deepEqual(
    items.map((item) => item.detail),
    [
      "copy:footer.command.details.write (w)",
      "copy:footer.command.details.wq (x)",
      "copy:footer.command.details.why",
    ],
  );
  assert.deepEqual(requestedKeys, [
    "footer.command.details.write",
    "footer.command.details.wq",
    "footer.command.details.why",
  ]);
});

test("workspace command completion provider leaves argument text to later providers", async () => {
  const completion = await importDist("app", "workspace", "command-completion.js");

  const items = completion.workspaceCommandCompletionItems({
    input: "edit README.md",
    cursorIndex: 7,
  });

  assert.deepEqual(items, []);
});

test("workspace command line completion provider suggests worldline command arguments", async () => {
  const completion = await importDist("app", "workspace", "command-completion.js");

  const strandItems = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "strand ",
      cursorIndex: 7,
      selectedCompletionIndex: 0,
    },
    entries: [],
  });
  const braidItems = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "braid pr",
      cursorIndex: 8,
      selectedCompletionIndex: 0,
    },
    entries: [],
  });

  assert.deepEqual(
    strandItems.map((item) => [item.label, item.detail]),
    [
      ["list", "Show worldline graph"],
      ["new from here", "Fork from current basis"],
      ["switch main", "Switch back to main"],
    ],
  );
  assert.deepEqual(strandItems[1].replacement, {
    start: 7,
    end: 7,
    text: "new from here",
  });
  assert.deepEqual(
    braidItems.map((item) => item.label),
    ["preview"],
  );
});

test("workspace command line completion preview documents commands and arguments", async () => {
  const [completion, preview] = await Promise.all([
    importDist("app", "workspace", "command-completion.js"),
    importDist("app", "workspace", "command-completion-preview.js"),
  ]);

  const commandPreview = preview.workspaceCommandLineCompletionPreview({
    commandLine: {
      input: "tt",
      cursorIndex: 2,
      selectedCompletionIndex: 0,
    },
    entries: [],
  });
  const argumentPreview = preview.workspaceCommandLineCompletionPreview({
    commandLine: {
      input: "strand n",
      cursorIndex: 8,
      selectedCompletionIndex: 0,
    },
    entries: [],
  });

  assert.equal(commandPreview.kind, "documentation");
  assert.equal(commandPreview.title, ":ttd");
  assert.match(commandPreview.lines[0], /Usage: :ttd/);
  assert.equal(argumentPreview.kind, "documentation");
  assert.equal(argumentPreview.title, ":strand");
  assert.match(argumentPreview.lines.join("\n"), /new from here/);
  const helpItem = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "help ",
      cursorIndex: 5,
      selectedCompletionIndex: 0,
    },
    entries: [],
  })[0];

  assert.equal(helpItem.label, "edit");
  assert.equal(helpItem.previewCommandName, "edit");
});

test("workspace command help reports unknown commands consistently", async () => {
  const catalog = await importDist("app", "workspace", "workspace-command-catalog.js");

  assert.equal(catalog.workspaceCommandHelpTitle("nope"), "Command help");
  assert.deepEqual(catalog.workspaceCommandHelpLines("nope"), ["Unknown command: nope"]);
});

test("workspace command help normalizes command names and aliases", async () => {
  const catalog = await importDist("app", "workspace", "workspace-command-catalog.js");

  assert.equal(catalog.workspaceCommandHelpTitle("Write"), ":write");
  assert.match(catalog.workspaceCommandHelpLines("W").join("\n"), /Usage: :write/);
});

test("workspace command line completion provider filters :edit files and directories", async () => {
  const [completion, fileSystem] = await Promise.all([
    importDist("app", "workspace", "command-completion.js"),
    importDist("ports", "file-system.js"),
  ]);

  const readme = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "edit R",
      cursorIndex: 6,
    },
    entries: editEntries(fileSystem),
  });
  const src = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "e s",
      cursorIndex: 3,
    },
    entries: editEntries(fileSystem),
  });
  const allEditEntries = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "edit ",
      cursorIndex: 5,
    },
    entries: editEntries(fileSystem),
  });
  const fuzzyReadme = completion.workspaceCommandLineCompletionItems({
    commandLine: {
      input: "edit rme",
      cursorIndex: 8,
    },
    entries: editEntries(fileSystem),
  });

  assert.deepEqual(
    readme.map((item) => item.label),
    ["README.md"],
  );
  assert.equal(readme[0].detail, "File");
  assert.equal(readme[0].kind, "file");
  assert.deepEqual(readme[0].replacement, {
    start: 5,
    end: 6,
    text: "README.md",
  });
  assert.deepEqual(
    src.map((item) => item.label),
    ["src/"],
  );
  assert.equal(src[0].detail, "Directory");
  assert.equal(src[0].kind, "directory");
  assert.deepEqual(src[0].replacement, {
    start: 2,
    end: 3,
    text: "src/",
  });
  assert.deepEqual(
    allEditEntries.map((item) => item.label),
    ["../", "src/", "README.md", "package.json"],
  );
  assert.deepEqual(
    fuzzyReadme.map((item) => item.label),
    ["README.md"],
  );
});

test("workspace command line completion provider returns bounded edit file previews", async () => {
  const [previewModule, fileSystem] = await Promise.all([
    importDist("app", "workspace", "command-completion-preview.js"),
    importDist("ports", "file-system.js"),
  ]);
  const entries = editEntries(fileSystem);

  const preview = previewModule.workspaceCommandLineCompletionPreview({
    commandLine: {
      input: "edit R",
      cursorIndex: 6,
      selectedCompletionIndex: 0,
    },
    entries,
    maxPreviewLines: 2,
    filePreview: {
      identity: entries[2],
      filePath: "/repo/README.md",
      result: {
        kind: previewModule.WORKSPACE_FILE_PREVIEW_RESULT_KIND.Loaded,
        lines: ["alpha", "beta", "gamma"],
        evidencePosture: "fixture",
      },
    },
  });

  assert.equal(preview.kind, "file");
  assert.equal(preview.title, "README.md");
  assert.deepEqual(preview.lines, ["alpha", "beta"]);
  assert.equal(preview.evidencePosture, "fixture");
});

test("workspace command line completion provider reports unavailable edit previews", async () => {
  const [previewModule, fileSystem] = await Promise.all([
    importDist("app", "workspace", "command-completion-preview.js"),
    importDist("ports", "file-system.js"),
  ]);
  const entries = editEntries(fileSystem);

  const unreadablePreview = previewModule.workspaceCommandLineCompletionPreview({
    commandLine: {
      input: "edit R",
      cursorIndex: 6,
      selectedCompletionIndex: 0,
    },
    entries,
    filePreview: {
      identity: entries[2],
      filePath: "/repo/README.md",
      result: {
        kind: previewModule.WORKSPACE_FILE_PREVIEW_RESULT_KIND.Unavailable,
        reason: "Unreadable file",
        evidencePosture: "fixture-unavailable",
      },
    },
  });
  const directoryPreview = previewModule.workspaceCommandLineCompletionPreview({
    commandLine: {
      input: "e ",
      cursorIndex: 2,
      selectedCompletionIndex: 1,
    },
    entries,
  });

  assert.equal(unreadablePreview.kind, "unavailable");
  assert.deepEqual(unreadablePreview.lines, ["Unreadable file"]);
  assert.equal(unreadablePreview.evidencePosture, "fixture-unavailable");
  assert.equal(directoryPreview.kind, "unavailable");
  assert.deepEqual(directoryPreview.lines, ["Directory preview unavailable"]);
  assert.equal(directoryPreview.evidencePosture, "unavailable");
});

test("command-line mode moves and accepts command completions", async () => {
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

  const [down] = keyBindings.updateFromKey(
    { type: "key", key: "down", ctrl: false, alt: false, shift: false },
    base,
    context,
  );
  const [up] = keyBindings.updateFromKey(
    { type: "key", key: "up", ctrl: false, alt: false, shift: false },
    down,
    context,
  );
  const [accepted, commands] = keyBindings.updateFromKey(
    { type: "key", key: "tab", ctrl: false, alt: false, shift: false },
    {
      ...base,
      commandLine: {
        active: true,
        input: "e",
        cursorIndex: 1,
        selectedCompletionIndex: 0,
      },
    },
    context,
  );

  assert.equal(down.commandLine.selectedCompletionIndex, 1);
  assert.equal(up.commandLine.selectedCompletionIndex, 0);
  assert.equal(accepted.commandLine.input, "edit ");
  assert.equal(accepted.commandLine.cursorIndex, 5);
  assert.equal(accepted.commandLine.selectedCompletionIndex, 0);
  assert.deepEqual(commands, []);
});

test("command-line mode accepts changing completions with enter before dispatch", async () => {
  const [keyBindings, titleScreen, editorMode, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("ports", "file-system.js"),
  ]);
  const context = mockKeyBindingContext();
  const entries = editEntries(fileSystem);
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode),
    focusPane: "editor",
    entries,
    commandLine: {
      active: true,
      input: "e",
      cursorIndex: 1,
      selectedCompletionIndex: 0,
    },
  });

  const [acceptedCommand, commandCommands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    context,
  );
  const [acceptedFile, fileCommands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    {
      ...acceptedCommand,
      commandLine: {
        ...acceptedCommand.commandLine,
        input: "edit R",
        cursorIndex: 6,
      },
    },
    context,
  );

  assert.equal(acceptedCommand.commandLine.input, "edit ");
  assert.equal(acceptedCommand.commandLine.cursorIndex, 5);
  assert.deepEqual(commandCommands, []);
  assert.equal(acceptedFile.commandLine.input, "edit README.md");
  assert.equal(acceptedFile.commandLine.cursorIndex, 14);
  assert.equal(fileCommands.length, 1);
});
