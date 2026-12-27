import assert from "node:assert/strict";
import test from "node:test";
import {
  fakeProductionTextSession,
  importDist,
  mockEditor,
  mockI18n,
  mockKeyBindingContext,
  mockRuntime,
  mockTitleScreenModel,
} from "./workspace-helpers.mjs";
import {
  producedRangeWhyReport as fakeProducedRangeWhyReport,
  unavailableRangeWhyReport as fakeUnavailableRangeWhyReport,
} from "./support/range-why-report-fixture.mjs";
import { byteOffset, commandTextCache, activeCommandLine } from "./workspace-command-line-fixtures.mjs";

test("enter dispatches why through retained range history when a cursor range is provable", async () => {
  const [keyBindings, runtimeModule, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const explainCalls = [];
  const productionTextSession = fakeProductionTextSession({
    explainRange: async (request) => {
      explainCalls.push(request);
      return {
        kind: "range-explained",
        report: fakeProducedRangeWhyReport(request.range),
      };
    },
  });
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      lines: ["alpha Jim"],
      cursorRow: 0,
      cursorCol: 7,
      lastVimEdit: undefined,
    }),
    focusPane: "editor",
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "text-buffer:0",
      readOnly: false,
      dirty: true,
      cache: commandTextCache("local draft"),
    }),
    commandLine: activeCommandLine("why"),
  });

  const [pendingWhy, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext({ nowMs: () => 90, deps: { productionTextSession } }),
  );
  const message = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const [notified] = runtime.update(message, pendingWhy);
  const [stale] = runtime.update(message, {
    ...pendingWhy,
    editor: {
      ...pendingWhy.editor,
      cursorCol: 8,
    },
  });
  const [staleBuffer] = runtime.update(message, {
    ...pendingWhy,
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/other.md",
      bufferId: "text-buffer:1",
      readOnly: false,
      dirty: true,
    }),
  });
  const [staleHead] = runtime.update(message, {
    ...pendingWhy,
    textAuthority: {
      ...pendingWhy.textAuthority,
      durability: {
        ...pendingWhy.textAuthority.durability,
        causal: { kind: "admitted", headId: "head:newer" },
      },
    },
  });

  assert.equal(pendingWhy.commandLine.active, false);
  assert.equal(commands.length, 1);
  assert.deepEqual(explainCalls, [{
    bufferId: "text-buffer:0",
    range: { startByte: byteOffset(6), endByte: byteOffset(9) },
    atMs: 90,
  }]);
  assert.equal(message.type, "why-range-result");
  assert.deepEqual(message.anchor, { row: 0, column: 7 });
  assert.equal(message.outcome.kind, "range");
  assert.equal(Object.hasOwn(message, "report"), false);
  assert.equal(Object.hasOwn(message, "obstruction"), false);
  assert.match(notified.inlinePanel.message, /ropeDiff receipt:range/);
  assert.equal(notified.inlinePanel.basisHeadId, "head:command");
  assert.equal(notified.inlinePanel.whyRangeReport, message.outcome.report);
  assert.ok(notified.inlinePanel.detailRows.some(row => row.includes("rewrite:range")));
  assert.ok(notified.inlinePanel.detailRows.some(row => row.includes("diff:range")));
  assert.ok(notified.inlinePanel.detailRows.some(row => row.includes("tick:range")));
  assert.doesNotMatch(notified.inlinePanel.message, /No meaningful command/);
  assert.equal(stale.inlinePanel, undefined);
  assert.equal(staleBuffer.inlinePanel, undefined);
  assert.equal(staleHead.inlinePanel, undefined);
});

test("enter dispatches why with typed unavailable range evidence", async () => {
  const [keyBindings, runtimeModule, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const productionTextSession = fakeProductionTextSession({
    explainRange: async (request) => ({
      kind: "range-explained",
      report: fakeUnavailableRangeWhyReport(request.range),
    }),
  });
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      lines: ["alpha Jim"],
      cursorRow: 0,
      cursorCol: 7,
      lastVimEdit: undefined,
    }),
    focusPane: "editor",
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "text-buffer:0",
      readOnly: false,
      dirty: true,
      cache: commandTextCache("local draft"),
    }),
    commandLine: activeCommandLine("why"),
  });

  const [pendingWhy, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext({ nowMs: () => 90, deps: { productionTextSession } }),
  );
  const message = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const [notified] = runtime.update(message, pendingWhy);

  assert.equal(pendingWhy.commandLine.active, false);
  assert.equal(message.type, "why-range-result");
  assert.equal(notified.inlinePanel.title, "Why range");
  assert.match(notified.inlinePanel.message, /jedit_why_range_retained_history_horizon/);
  assert.doesNotMatch(notified.inlinePanel.message, /No meaningful command/);
});

test("enter dispatches why with typed range obstruction evidence", async () => {
  const [keyBindings, runtimeModule, titleScreen, editorMode, authority] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("ui", "title-screen.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
  ]);
  const productionTextSession = fakeProductionTextSession({
    explainRange: async () => ({
      kind: "obstructed",
      obstruction: {
        code: "text-buffer-why-range-obstructed",
        issue: {
          source: "production-text",
          level: "error",
          code: "text-buffer-why-range-obstructed",
          message: "range explanation failed",
        },
      },
    }),
  });
  const model = mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      lines: ["alpha Jim"],
      cursorRow: 0,
      cursorCol: 7,
      lastVimEdit: undefined,
    }),
    focusPane: "editor",
    i18n: mockI18n({
      translations: {
        "why.range_obstructed_title": "Range why blocked",
      },
    }),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "text-buffer:0",
      readOnly: false,
      dirty: true,
    }),
    commandLine: activeCommandLine("why"),
  });

  const [pendingWhy, commands] = keyBindings.updateFromKey(
    { type: "key", key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext({ nowMs: () => 90, deps: { productionTextSession } }),
  );
  const message = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const [notified] = runtime.update(message, pendingWhy);

  assert.equal(pendingWhy.commandLine.active, false);
  assert.equal(message.type, "why-range-result");
  assert.equal(notified.inlinePanel.title, "Range why blocked");
  assert.match(notified.inlinePanel.message, /text-buffer-why-range-obstructed/);
  assert.match(notified.inlinePanel.message, /range explanation failed/);
  assert.doesNotMatch(notified.inlinePanel.message, /No meaningful command/);
});

test("command provenance validates slice 1 Vim edit targets", async () => {
  const [mode, syntax, executor, authority, provenance] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-chord-syntax.js"),
    importDist("app", "workspace", "vim-command-executor.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "workspace", "command-provenance.js"),
  ]);
  const cases = [
    {
      command: "dw",
      keys: ["d", "w"],
      lines: ["alpha beta"],
      targetKind: "motion",
      shape: "charwise",
    },
    {
      command: "ciw",
      keys: ["c", "i", "w"],
      lines: ["alpha beta"],
      targetKind: "textObject",
      shape: "charwise",
    },
    {
      command: "dd",
      keys: ["d", "d"],
      lines: ["alpha", "beta"],
      targetKind: "motion",
      shape: "linewise",
    },
    {
      command: "gUap",
      keys: ["g", "U", "a", "p"],
      lines: ["alpha", "beta", "", "gamma"],
      targetKind: "textObject",
      shape: "linewise",
    },
  ];

  for (const item of cases) {
    const editor = mockEditor(mode, { lines: item.lines, cursorRow: 0, cursorCol: 0 });
    const edited = executor.applyVimChordSyntaxToEditor(editor, syntax.parseVimChordSyntax(item.keys));
    assert.ok(edited.lastVimEdit, `${item.command} should record repeat/provenance state`);
    const event = provenance.createJeditCommandEvent({
      editor: edited,
      repeat: edited.lastVimEdit,
      textAuthority: authority.openedWorkspaceTextAuthority({
        profile: "echoHosted",
        filePath: "/repo/notes.md",
        bufferId: "buffer:notes",
        readOnly: false,
        dirty: true,
        lastReceiptId: `receipt:${item.command}`,
      }),
    });

    assert.equal(event.kind, "vim");
    assert.equal(event.command, item.command);
    assert.equal(event.target.kind, item.targetKind);
    assert.equal(event.target.shape, item.shape);
    assert.equal(event.receipt.posture, "received");
    assert.equal(event.receiptId, `receipt:${item.command}`);
    assert.equal(event.target.rangeEnd > event.target.rangeStart, true);
    assert.match(event.summary, new RegExp(`^${item.command} `));
  }
});

test("command provenance reports pending posture while a new edit is in flight", async () => {
  const [editorMode, authority, provenance] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "workspace", "command-provenance.js"),
  ]);
  const editor = mockEditor(editorMode, {
    lastVimEdit: {
      keys: ["c", "i", "w"],
      description: "operatorTextObject:change:",
      replayPolicy: "resolve-current-basis",
      sourceBasisDigest: "basis:pending",
      target: {
        basisDigest: "basis:pending",
        rangeStart: 0,
        rangeEnd: 5,
        shape: "charwise",
      },
    },
  });
  const opened = authority.openedWorkspaceTextAuthority({
    profile: "echoHosted",
    filePath: "/repo/notes.md",
    bufferId: "buffer:notes",
    readOnly: false,
    dirty: true,
    lastReceiptId: "receipt:old",
  });

  const event = provenance.createJeditCommandEvent({
    editor,
    repeat: editor.lastVimEdit,
    textAuthority: authority.workspaceTextAuthorityWithPendingEdit(opened, 7, authority.WorkspaceTextPendingCommandKinds.Vim),
  });

  assert.equal(event.kind, "vim");
  assert.equal(event.receipt.posture, "pending");
  assert.equal(event.receiptId, undefined);
  assert.match(event.summary, /receipt pending/);
});

test("command provenance prefers stored command events over mutable editor repeat state", async () => {
  const [editorMode, syntax, executor, authority, provenance] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-chord-syntax.js"),
    importDist("app", "workspace", "vim-command-executor.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "workspace", "command-provenance.js"),
  ]);
  const opened = authority.openedWorkspaceTextAuthority({
    profile: "echoHosted",
    filePath: "/repo/notes.md",
    bufferId: "buffer:notes",
    readOnly: false,
    dirty: true,
    lastReceiptId: "receipt:dw",
  });
  const deleted = executor.applyVimChordSyntaxToEditor(
    mockEditor(editorMode, { lines: ["alpha beta"], cursorRow: 0, cursorCol: 0 }),
    syntax.parseVimChordSyntax(["d", "w"]),
  );
  assert.ok(deleted.lastVimEdit);
  const event = provenance.createJeditCommandEvent({
    editor: deleted,
    requestId: 12,
    repeat: deleted.lastVimEdit,
    textAuthority: opened,
  });
  assert.equal(event.kind, "vim");

  const report = provenance.explainLastJeditCommand(
    mockEditor(editorMode, {
      lastVimEdit: {
        keys: ["c", "i", "w"],
        description: "operatorTextObject:change:",
        replayPolicy: "resolve-current-basis",
        sourceBasisDigest: "basis:stale",
        target: {
          basisDigest: "basis:stale",
          rangeStart: 0,
          rangeEnd: 5,
          shape: "charwise",
        },
      },
    }),
    authority.openedWorkspaceTextAuthority({
      ...opened,
      lastCommandEvent: event,
    }),
  );

  assert.equal(report.kind, "event");
  assert.match(report.message, /command: dw/);
  assert.match(report.message, /receipt: receipt:dw/);
  assert.doesNotMatch(report.message, /command: ciw/);
});

test("pending non-Vim edits do not rewrite stored command receipt posture", async () => {
  const [editorMode, syntax, executor, authority, provenance] = await Promise.all([
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "vim-chord-syntax.js"),
    importDist("app", "workspace", "vim-command-executor.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "workspace", "command-provenance.js"),
  ]);
  const opened = authority.openedWorkspaceTextAuthority({
    profile: "echoHosted",
    filePath: "/repo/notes.md",
    bufferId: "buffer:notes",
    readOnly: false,
    dirty: true,
    lastReceiptId: "receipt:dw",
  });
  const deleted = executor.applyVimChordSyntaxToEditor(
    mockEditor(editorMode, { lines: ["alpha beta"], cursorRow: 0, cursorCol: 0 }),
    syntax.parseVimChordSyntax(["d", "w"]),
  );
  assert.ok(deleted.lastVimEdit);
  const event = provenance.createJeditCommandEvent({
    editor: deleted,
    requestId: 12,
    repeat: deleted.lastVimEdit,
    textAuthority: opened,
  });
  assert.equal(event.kind, "vim");
  const pendingInsert = authority.workspaceTextAuthorityWithPendingEdit(
    authority.openedWorkspaceTextAuthority({
      ...opened,
      lastCommandEvent: event,
    }),
    13,
  );

  const report = provenance.explainLastJeditCommand(undefined, pendingInsert);

  assert.equal(report.kind, "event");
  assert.match(report.message, /command: dw/);
  assert.match(report.message, /receipt: receipt:dw/);
  assert.doesNotMatch(report.message, /receipt: pending/);
});
