import assert from "node:assert/strict";
import test from "node:test";
import { importDist, fakeProductionTextSession, mockDeps, mockKeyBindingContext, mockRuntime } from "./workspace-helpers.mjs";
import {
  HOST_FINGERPRINT_A,
  HOST_FINGERPRINT_B,
  EXISTING_SAVE_BLOCK_CASES,
  textWorkspaceModel,
  workspaceReadingCache,
  textBasisRequest,
  testTextBasis,
} from "./workspace-text-cutover-fixtures.mjs";

test("ctrl-s exports a full production snapshot and checkpoints without direct local save first", async () => {
  const [keyBindings, runtimeModule, modeModule, authority, profile, checkpointEvidence] =
    await Promise.all([
      importDist("app", "workspace", "key-bindings.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
      importDist("ports", "text-authority-evidence.js"),
    ]);
  const savedFiles = [];
  const exportCalls = [];
  const checkpointCalls = [];
  const documentLines = Array.from(
    { length: 30 },
    (_, index) => `line ${index}`,
  );
  const productionTextSession = {
    exportSnapshot: async (request) => {
      exportCalls.push(request);
      return {
        kind: "exported",
        text: documentLines.join("\n"),
        readingId: "reading:export",
        basisHeadId: request.basisHeadId,
      };
    },
    checkpointBuffer: async (request) => {
      checkpointCalls.push(request);
      return {
        kind: "checkpointed",
        result: {
          checkpointId: "checkpoint:save",
          textBasis: {
            ...testTextBasis(documentLines.join("\n")),
            basisHeadId: request.basisHeadId,
          },
        },
      };
    },
  };
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      lines: ["stale"],
    }),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      hostFingerprint: HOST_FINGERPRINT_A,
      cache: workspaceReadingCache({ readingId: "reading:dirty", lines: ["stale"] }),
    }),
  };
  const context = {
    ...mockKeyBindingContext(),
    nowMs: () => 99,
    deps: mockDeps({
      editorFile: {
        loadEditorFile: () => ({
          lines: ["stale"],
          readOnly: false,
          fingerprint: HOST_FINGERPRINT_A,
        }),
        saveEditorFile: (filePath, lines) => {
          savedFiles.push({ filePath, lines });
        },
      },
      productionTextSession,
    }),
  };

  const [pendingSave, commands] = keyBindings.updateFromKey(
    { key: "s", ctrl: true, alt: false, shift: false },
    model,
    context,
  );
  assert.equal(commands.length, 1);
  const exportMessage = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );
  const [exportedModel, checkpointCommands] = runtime.update(
    exportMessage,
    pendingSave,
  );
  assert.equal(checkpointCommands.length, 1);
  const checkpointMessage = await checkpointCommands[0]();
  const [checkpointedModel] = runtime.update(checkpointMessage, exportedModel);

  assert.deepEqual(exportCalls, [
    {
      bufferId: "buffer:notes",
      ...textBasisRequest("stale"),
      atMs: 99,
    },
  ]);
  assert.deepEqual(savedFiles, [
    { filePath: "/repo/notes.txt", lines: documentLines },
  ]);
  assert.deepEqual(checkpointCalls, [{
    bufferId: "buffer:notes",
    basisHeadId: "head:test",
    checkpointKind: checkpointEvidence.CheckpointKinds.ManualSave,
    atMs: 0,
  }]);
  assert.equal(
    checkpointedModel.textAuthority.lastExportReadingId,
    "reading:export",
  );
  assert.equal(
    checkpointedModel.textAuthority.lastCheckpointId,
    "checkpoint:save",
  );
  assert.equal(checkpointedModel.textAuthority.hostBasis, "file");
  assert.equal(checkpointedModel.textAuthority.materialization, "materialized");
  assert.equal(checkpointedModel.textAuthority.hostFingerprint.algorithm, "sha256");
  assert.equal(checkpointedModel.editor.dirty, false);
});

test("repeated ctrl-s keeps the first successful export and refuses the stale second write", async () => {
  const [keyBindings, runtimeModule, modeModule, authority, profile] =
    await Promise.all([
      importDist("app", "workspace", "key-bindings.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "editor", "mode.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "text-runtime-profile.js"),
    ]);
  const savedFiles = [];
  const exportCalls = [];
  let materialized = false;
  const productionTextSession = fakeProductionTextSession({
    exportSnapshot: async (request) => {
      exportCalls.push(request);
      return {
        kind: "exported",
        text: "fresh",
        readingId: "reading:export",
        basisHeadId: request.basisHeadId,
      };
    },
  });
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      lines: ["stale"],
    }),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      hostFingerprint: HOST_FINGERPRINT_A,
      cache: workspaceReadingCache({ lines: ["stale"] }),
    }),
  };
  const context = {
    ...mockKeyBindingContext(),
    nowMs: () => 99,
    deps: mockDeps({
      editorFile: {
        loadEditorFile: () => ({
          lines: materialized ? ["fresh"] : ["stale"],
          readOnly: false,
          fingerprint: materialized ? HOST_FINGERPRINT_B : HOST_FINGERPRINT_A,
        }),
        saveEditorFile: (filePath, lines) => {
          materialized = true;
          savedFiles.push({ filePath, lines });
        },
      },
      productionTextSession,
    }),
  };

  const [firstSave, firstCommands] = keyBindings.updateFromKey(
    { key: "s", ctrl: true, alt: false, shift: false },
    model,
    context,
  );
  const [secondSave, secondCommands] = keyBindings.updateFromKey(
    { key: "s", ctrl: true, alt: false, shift: false },
    firstSave,
    context,
  );
  const firstExport = firstCommands[0]();
  const secondExport = secondCommands[0]();
  const firstMessage = await firstExport;
  const secondMessage = await secondExport;
  const runtime = runtimeModule.createWorkspaceRuntime(mockRuntime({ productionTextSession }));
  const [settledFirst, firstCheckpointCommands] = runtime.update(firstMessage, secondSave);
  const [exportedModel, followUpCommands] = runtime.update(secondMessage, settledFirst);
  assert.deepEqual(exportedModel.textAuthority.hostFingerprint, firstMessage.result.hostFingerprint);
  assert.equal(firstCheckpointCommands.length, 0);
  assert.equal(exportCalls.length, 2);
  assert.deepEqual(savedFiles, [{ filePath: "/repo/notes.txt", lines: ["fresh"] }]);
  assert.equal(secondMessage.result.kind, "obstructed");
  assert.equal(exportedModel.textAuthority.dirty, false, "the first write saved this exact head");
  assert.match(exportedModel.notifications.items.at(-1).message, /changed on disk after open/);
  assert.equal(followUpCommands.length, 1, "only toast expiry may follow an obstructed export");
});

for (const blockCase of EXISTING_SAVE_BLOCK_CASES) {
  test(`ctrl-s blocks materialization when ${blockCase.title}`, async () => {
    const [keyBindings, runtimeModule, modeModule, authority, profile] =
      await Promise.all([
        importDist("app", "workspace", "key-bindings.js"),
        importDist("app", "workspace", "runtime.js"),
        importDist("app", "workspace", "editor", "mode.js"),
        importDist("app", "workspace", "workspace-text-authority.js"),
        importDist("app", "text-runtime-profile.js"),
      ]);
    const savedFiles = [];
    const loadedFiles = [];
    const exportCalls = [];
    const checkpointCalls = [];
    const filePath = "/repo/notes.txt";
    const productionTextSession = {
      exportSnapshot: async (request) => {
        exportCalls.push(request);
        return {
          kind: "exported",
          text: "local draft",
          readingId: "reading:export",
          basisHeadId: "head:export",
        };
      },
      checkpointBuffer: async (request) => {
        checkpointCalls.push(request);
        return {
          kind: "checkpointed",
          result: {
            checkpointId: "checkpoint:save",
          },
        };
      },
    };
    const model = {
      ...textWorkspaceModel(modeModule, authority, profile, {
        dirty: true,
        lines: ["local draft"],
      }),
      textAuthority: authority.openedWorkspaceTextAuthority({
        profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
        filePath,
        bufferId: "buffer:notes",
        readOnly: false,
        dirty: true,
        hostFingerprint: HOST_FINGERPRINT_A,
        cache: workspaceReadingCache({ readingId: "reading:local", lines: ["local draft"] }),
      }),
    };
    const context = {
      ...mockKeyBindingContext(),
      nowMs: () => 102,
      deps: mockDeps({
        editorFile: {
          loadEditorFile: (loadedPath) => {
            loadedFiles.push(loadedPath);
            return blockCase.observed(loadedPath);
          },
          saveEditorFile: (savedPath, lines) => {
            savedFiles.push({ filePath: savedPath, lines });
          },
        },
        productionTextSession,
      }),
    };

    const [pendingSave, commands] = keyBindings.updateFromKey(
      { key: "s", ctrl: true, alt: false, shift: false },
      model,
      context,
    );
    assert.equal(commands.length, 1);
    const exportMessage = await commands[0]();
    const runtime = runtimeModule.createWorkspaceRuntime(
      mockRuntime({ productionTextSession }),
    );
    const [blockedModel] = runtime.update(exportMessage, pendingSave);

    assert.deepEqual(loadedFiles, [filePath]);
    assert.deepEqual(exportCalls, [{
      bufferId: "buffer:notes",
      ...textBasisRequest("local draft"),
      atMs: 102,
    }]);
    assert.deepEqual(savedFiles, []);
    assert.deepEqual(checkpointCalls, []);
    assert.equal(exportMessage.result.kind, "obstructed");
    assert.match(exportMessage.result.issue.message, blockCase.message);
    assert.equal(blockedModel.textAuthority.dirty, true);
    assert.equal(blockedModel.textAuthority.hostBasis, "file");
    assert.deepEqual(
      blockedModel.textAuthority.hostFingerprint,
      HOST_FINGERPRINT_A,
    );
    assert.equal(blockedModel.textAuthority.materialization, "unmaterialized");
    assert.equal(blockedModel.editor.dirty, true);
  });
}

test("ctrl-s blocks materialization when a missing-open path appeared", async () => {
  const [keyBindings, runtimeModule, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const savedFiles = [];
  const loadedFiles = [];
  const exportCalls = [];
  const checkpointCalls = [];
  const productionTextSession = {
    exportSnapshot: async (request) => {
      exportCalls.push(request);
      return {
        kind: "exported",
        text: "local draft",
        readingId: "reading:export",
        basisHeadId: "head:export",
      };
    },
    checkpointBuffer: async (request) => {
      checkpointCalls.push(request);
      return {
        kind: "checkpointed",
        result: {
          checkpointId: "checkpoint:save",
        },
      };
    },
  };
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      dirty: true,
      lines: ["local draft"],
    }),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/new.txt",
      bufferId: "buffer:new",
      readOnly: false,
      dirty: true,
      materialization: "unmaterialized",
      hostBasis: "missing",
      cache: workspaceReadingCache({
        bufferId: "buffer:new", readingId: "reading:local", lines: ["local draft"],
      }),
    }),
  };
  const context = {
    ...mockKeyBindingContext(),
    nowMs: () => 100,
    deps: mockDeps({
      editorFile: {
        loadEditorFile: (filePath) => {
          loadedFiles.push(filePath);
          return { lines: ["external"], readOnly: false };
        },
        saveEditorFile: (filePath, lines) => {
          savedFiles.push({ filePath, lines });
        },
      },
      productionTextSession,
    }),
  };

  const [pendingSave, commands] = keyBindings.updateFromKey(
    { key: "s", ctrl: true, alt: false, shift: false },
    model,
    context,
  );
  assert.equal(commands.length, 1);
  const exportMessage = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );
  const [blockedModel] = runtime.update(exportMessage, pendingSave);

  assert.deepEqual(exportCalls, [{
    bufferId: "buffer:new",
    ...textBasisRequest("local draft"),
    atMs: 100,
  }]);
  assert.deepEqual(loadedFiles, ["/repo/new.txt"]);
  assert.equal(exportMessage.result.kind, "obstructed");
  assert.match(exportMessage.result.issue.message, /appeared on disk after open/);
  assert.deepEqual(savedFiles, []);
  assert.deepEqual(checkpointCalls, []);
  assert.equal(blockedModel.textAuthority.dirty, true);
  assert.equal(blockedModel.textAuthority.materialization, "unmaterialized");
  assert.equal(blockedModel.editor.dirty, true);
});
