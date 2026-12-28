import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockDeps, mockRuntime } from "./workspace-helpers.mjs";
import {
  byteOffset,
  editReadingText,
  textWorkspaceModel,
  textWindowReading,
  appliedTextOutcome,
  textBasisRequest,
} from "./workspace-text-cutover-fixtures.mjs";

test("insert and delete keys render only admitted production observations", async () => {
  const [viewerKey, runtimeModule, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "viewer-key.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const edits = [];
  const observed = [];
  const lineDiffRequests = [];
  const productionTextSession = {
    insertText: async (request) => {
      edits.push(["insert", request]);
      return appliedTextOutcome("receipt:insert", "aXbc");
    },
    deleteRange: async (request) => {
      edits.push(["delete", request]);
      return appliedTextOutcome("receipt:delete", editReadingText(observed.length + 1));
    },
    observeWindow: async (request) => {
      observed.push(request);
      return {
        kind: "observed",
        observed: {
          value: textWindowReading({
            readingId: `reading:${observed.length}`,
            lines: [editReadingText(observed.length)],
            textBasis: { basisHeadId: request.basisHeadId, byteRange: request.byteRange },
          }),
        },
      };
    },
    observeCausalLineDiff: async (request) => {
      lineDiffRequests.push(request);
      return {
        kind: "causal-line-diff-observed",
        reading: {
          worldlineId: "fixture:worldline",
          basisHeadId: request.basisHeadId,
          nextHeadId: request.nextHeadId,
          insertedLineCount: 0,
          deletedLineCount: 0,
          tickReceiptIds: [],
          rewriteIds: [],
          diffIds: [],
          markers: [],
          deletions: [],
          observerVersion: "test-fixture",
        },
      };
    },
  };
  const baseModel = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      mode: modeModule.EditorModes.Insert,
      lines: ["abc"],
      cursorCol: 1,
    }),
    causalGutterBasis: { kind: "last-save" },
  };

  const [pendingInsert, insertCommands] = viewerKey.updateViewerFromKey(
    { key: "X", ctrl: false, alt: false, shift: true },
    baseModel,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  assert.deepEqual(pendingInsert.editor.lines, ["abc"]);
  assert.equal(pendingInsert.editor.cursorCol, 1);
  assert.equal(pendingInsert.editor.dirty, false);
  assert.equal(pendingInsert.textAuthority.dirty, false);
  assert.equal(pendingInsert.textAuthority.durability.intent.kind, "pending");

  const insertMessage = await insertCommands[0]();
  assert.equal(lineDiffRequests[0].basisHeadId, "head:test");
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({
      productionTextSession,
    }),
  );
  const [insertedModel] = runtime.update(insertMessage, pendingInsert);

  assert.deepEqual(baseModel.editor.lines, ["abc"]);
  assert.deepEqual(edits[0], [
    "insert",
    {
      bufferId: "buffer:notes", basisHeadId: "head:test",
      startByte: byteOffset(1),
      insertText: "X",
      atMs: 12,
    },
  ]);
  assert.deepEqual(insertedModel.editor.lines, ["aXbc"]);
  assert.equal(insertedModel.textAuthority.lastReceiptId, "receipt:insert");
  assert.equal(insertedModel.textAuthority.dirty, true);
  assert.equal(insertedModel.textAuthority.durability.lineChanges.kind, "available");
  assert.equal(insertedModel.textAuthority.durability.lineChanges.basisHeadId, "head:test");

  const normalModel = {
    ...insertedModel,
    editor: {
      ...insertedModel.editor,
      mode: modeModule.EditorModes.Normal,
      cursorCol: 1,
    },
  };
  const [pendingDelete, deleteCommands] = viewerKey.updateViewerFromKey(
    { key: "x", ctrl: false, alt: false, shift: false },
    normalModel,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  assert.deepEqual(pendingDelete.editor.lines, ["aXbc"]);
  assert.equal(pendingDelete.editor.dirty, true);
  assert.equal(pendingDelete.textAuthority.dirty, true);
  assert.equal(pendingDelete.textAuthority.durability.intent.kind, "pending");

  const deleteMessage = await deleteCommands[0]();
  const [deletedModel] = runtime.update(deleteMessage, pendingDelete);

  assert.deepEqual(edits[1], [
    "delete",
    {
      bufferId: "buffer:notes", basisHeadId: "fixture:head:receipt:insert",
      startByte: byteOffset(1),
      endByte: byteOffset(2),
      atMs: 12,
    },
  ]);
  assert.deepEqual(deletedModel.editor.lines, ["abc"]);
  assert.equal(deletedModel.textAuthority.lastReceiptId, "receipt:delete");
  assert.equal(deletedModel.textAuthority.dirty, true);

  const backspaceModel = {
    ...deletedModel,
    editor: {
      ...deletedModel.editor,
      mode: modeModule.EditorModes.Insert,
      cursorCol: 1,
    },
  };
  const [pendingBackspace, backspaceCommands] = viewerKey.updateViewerFromKey(
    { key: "backspace", ctrl: false, alt: false, shift: false },
    backspaceModel,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  assert.deepEqual(pendingBackspace.editor.lines, ["abc"]);

  const backspaceMessage = await backspaceCommands[0]();
  const [backspacedModel] = runtime.update(backspaceMessage, pendingBackspace);

  assert.deepEqual(edits[2], [
    "delete",
    {
      bufferId: "buffer:notes", basisHeadId: "fixture:head:receipt:delete",
      startByte: byteOffset(0),
      endByte: byteOffset(1),
      atMs: 12,
    },
  ]);
  assert.deepEqual(backspacedModel.editor.lines, ["bc"]);
});

test("normal mode dd submits a production line delete edit", async () => {
  const [viewerKey, runtimeModule, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "viewer-key.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const deletes = [];
  const productionTextSession = {
    deleteRange: async (request) => {
      deletes.push(request);
      return appliedTextOutcome("receipt:dd", "one\nthree");
    },
    observeWindow: async (request) => ({
      kind: "observed",
      observed: {
        value: textWindowReading({
          readingId: "reading:dd",
          lines: ["one", "three"],
          textBasis: { basisHeadId: request.basisHeadId, byteRange: request.byteRange },
        }),
      },
    }),
  };
  const model = textWorkspaceModel(modeModule, authority, profile, {
    lines: ["one", "two", "three"],
    cursorRow: 1,
    cursorCol: 1,
  });
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );

  const [pendingDelete, pendingCommands] = viewerKey.updateViewerFromKey(
    { key: "d", ctrl: false, alt: false, shift: false },
    model,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  const [queuedDelete, deleteCommands] = viewerKey.updateViewerFromKey(
    { key: "d", ctrl: false, alt: false, shift: false },
    pendingDelete,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  const deleteMessage = await deleteCommands[0]();
  const [deletedModel] = runtime.update(deleteMessage, queuedDelete);

  assert.equal(pendingCommands.length, 0);
  assert.deepEqual(deletes, [
    {
      bufferId: "buffer:notes", basisHeadId: "head:test",
      startByte: byteOffset(4),
      endByte: byteOffset(8),
      atMs: 12,
    },
  ]);
  assert.deepEqual(deletedModel.editor.lines, ["one", "three"]);
  assert.equal(deletedModel.editor.mode, modeModule.EditorModes.Normal);
  assert.equal(deletedModel.editor.cursorRow, 1);
  assert.equal(deletedModel.editor.cursorCol, 0);
});

test("normal mode cw submits a production change edit and enters insert mode", async () => {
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
    replaceRange: async (request) => {
      replacements.push(request);
      return appliedTextOutcome("receipt:cw", " beta");
    },
    observeWindow: async (request) => ({
      kind: "observed",
      observed: {
        value: textWindowReading({
          readingId: "reading:cw",
          lines: [" beta"],
          textBasis: { basisHeadId: request.basisHeadId, byteRange: request.byteRange },
        }),
      },
    }),
  };
  const model = textWorkspaceModel(modeModule, authority, profile, {
    lines: ["alpha beta"],
    cursorCol: 0,
  });
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );

  const [pendingChange] = viewerKey.updateViewerFromKey(
    { key: "c", ctrl: false, alt: false, shift: false },
    model,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  const [queuedChange, changeCommands] = viewerKey.updateViewerFromKey(
    { key: "w", ctrl: false, alt: false, shift: false },
    pendingChange,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  assert.deepEqual(queuedChange.editor.lines, ["alpha beta"]);
  assert.equal(queuedChange.editor.mode, modeModule.EditorModes.Normal);
  const changeMessage = await changeCommands[0]();
  const [changedModel] = runtime.update(changeMessage, queuedChange);

  assert.deepEqual(replacements, [
    {
      bufferId: "buffer:notes", basisHeadId: "head:test",
      startByte: byteOffset(0),
      endByte: byteOffset(5),
      insertText: "",
      atMs: 12,
    },
  ]);
  assert.deepEqual(changedModel.editor.lines, [" beta"]);
  assert.equal(changedModel.editor.mode, modeModule.EditorModes.Insert);
  assert.equal(changedModel.editor.register.kind, "char");
  assert.equal(changedModel.editor.register.text, "alpha");
  assert.equal(changedModel.editor.cursorCol, 0);
});

test("cursor movement on production text changes UI only and does not submit edits", async () => {
  const [viewerKey, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-key.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const productionTextSession = {
    insertText: async () => {
      throw new Error("movement must not submit insert");
    },
    deleteRange: async () => {
      throw new Error("movement must not submit delete");
    },
  };
  const model = textWorkspaceModel(modeModule, authority, profile, {
    mode: modeModule.EditorModes.Normal,
    lines: ["abc"],
    cursorCol: 0,
  });

  const [nextModel, commands] = viewerKey.updateViewerFromKey(
    { key: "l", ctrl: false, alt: false, shift: false },
    model,
    mockDeps().sourceHighlighter,
    productionTextSession,
  );

  assert.equal(nextModel.editor.cursorCol, 1);
  assert.deepEqual(nextModel.editor.lines, ["abc"]);
  assert.equal(commands.length, 0);
});

test("viewport movement requests a bounded read without submitting edits", async () => {
  const [viewerKey, runtimeModule, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "viewer-key.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const observed = [];
  const productionTextSession = {
    deleteRange: async () => {
      throw new Error("viewport movement must not submit delete");
    },
    observeWindow: async (request) => {
      observed.push(request);
      const startLine = request.aperture.cursorLine;
      return {
        kind: "observed",
        observed: {
          value: {
            readingId: "reading:viewport",
            lines: [{
              lineNumber: startLine,
              startByte: startLine * 8,
              endByte: startLine * 8 + 24,
              text: "line after viewport move",
            }],
            startLine,
            lineCount: 1,
            totalLineCount: 40,
            hasMoreBefore: startLine > 0,
            hasMoreAfter: true,
            cursorLine: startLine,
            viewportLineCount: request.aperture.viewportLineCount,
            truncated: false,
          },
        },
      };
    },
  };
  const model = textWorkspaceModel(modeModule, authority, profile, {
    mode: modeModule.EditorModes.Normal,
    lines: Array.from({ length: 40 }, (_, index) => `line ${index}`),
    cursorRow: 0,
    cursorCol: 0,
  });

  const [pendingRead, commands] = viewerKey.updateViewerFromKey(
    { key: "pagedown", ctrl: false, alt: false, shift: false },
    {
      ...model,
      rows: 8,
    },
    mockDeps().sourceHighlighter,
    productionTextSession,
  );
  const message = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );
  const [readModel] = runtime.update(message, pendingRead);

  assert.equal(commands.length, 1);
  assert.deepEqual(observed, [
      {
        bufferId: "buffer:notes",
        ...textBasisRequest("abc"),
        aperture: {
        cursorLine: pendingRead.editor.scrollRow,
        viewportLineCount: 4,
        beforeLines: 0,
        afterLines: 0,
        maxBytes: 1048576,
      },
      atMs: 12,
    },
  ]);
  assert.equal(readModel.textAuthority.cache.coverage, "window");
  assert.equal(readModel.textAuthority.cache.startLine, pendingRead.editor.scrollRow);
  assert.deepEqual(readModel.editor.lines, model.editor.lines);
});
