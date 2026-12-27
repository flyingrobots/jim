import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockDeps, mockKeyBindingContext, mockRuntime } from "./workspace-helpers.mjs";
import { HOST_FINGERPRINT_A, textWorkspaceModel, workspaceReadingCache, testTextBasis } from "./workspace-text-cutover-fixtures.mjs";

test("ctrl-s blocks without saving when full snapshot export obstructs", async () => {
  const [keyBindings, runtimeModule, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const savedFiles = [];
  const loadedFiles = [];
  const checkpointCalls = [];
  const productionTextSession = {
    exportSnapshot: async () => ({
      kind: "obstructed",
      obstruction: {
        code: "text-buffer-export-obstructed",
        issue: {
          message: "Text export requires a full untruncated text snapshot.",
          level: "error",
          source: "command",
          atMs: 103,
        },
      },
    }),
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
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      hostFingerprint: HOST_FINGERPRINT_A,
      cache: workspaceReadingCache({ readingId: "reading:local", lines: ["local draft"] }),
    }),
  };
  const context = {
    ...mockKeyBindingContext(),
    nowMs: () => 103,
    deps: mockDeps({
      editorFile: {
        loadEditorFile: (filePath) => {
          loadedFiles.push(filePath);
          return {
            lines: ["local draft"],
            readOnly: false,
            fingerprint: HOST_FINGERPRINT_A,
          };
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

  assert.deepEqual(loadedFiles, []);
  assert.deepEqual(savedFiles, []);
  assert.deepEqual(checkpointCalls, []);
  assert.equal(exportMessage.result.kind, "obstructed");
  assert.match(exportMessage.result.issue.message, /full untruncated text snapshot/);
  assert.equal(blockedModel.textAuthority.dirty, true);
  assert.equal(blockedModel.textAuthority.materialization, "unmaterialized");
  assert.equal(blockedModel.editor.dirty, true);
});

test("ctrl-s materializes a missing-open path when it is still absent", async () => {
  const [keyBindings, runtimeModule, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("app", "workspace", "runtime.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const savedFiles = [];
  const loadedFiles = [];
  const productionTextSession = {
    exportSnapshot: async (request) => ({
      kind: "exported",
      text: "local draft",
      readingId: "reading:export",
      basisHeadId: request.basisHeadId,
    }),
    checkpointBuffer: async (request) => ({
      kind: "checkpointed",
      result: {
        checkpointId: "checkpoint:save",
        textBasis: {
          ...testTextBasis("local draft"),
          basisHeadId: request.basisHeadId,
        },
      },
    }),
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
    nowMs: () => 101,
    deps: mockDeps({
      editorFile: {
        loadEditorFile: (filePath) => {
          loadedFiles.push(filePath);
          return { kind: "missing", filePath };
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
  const [exportedModel, checkpointCommands] = runtime.update(
    exportMessage,
    pendingSave,
  );
  assert.equal(checkpointCommands.length, 1);
  const checkpointMessage = await checkpointCommands[0]();
  const [checkpointedModel] = runtime.update(checkpointMessage, exportedModel);

  assert.deepEqual(loadedFiles, ["/repo/new.txt"]);
  assert.deepEqual(savedFiles, [
    { filePath: "/repo/new.txt", lines: ["local draft"] },
  ]);
  assert.equal(checkpointedModel.textAuthority.hostBasis, "file");
  assert.equal(checkpointedModel.textAuthority.materialization, "materialized");
  assert.equal(checkpointedModel.editor.dirty, false);
});
