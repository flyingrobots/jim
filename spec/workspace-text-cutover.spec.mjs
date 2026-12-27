import assert from "node:assert/strict";
import test from "node:test";
import { fileHostBasis } from "./host-basis-helpers.mjs";
import { importDist, mockDeps, mockI18n, mockJeditTheme, mockRuntime, surfaceText } from "./workspace-helpers.mjs";
import {
  projectedViewerModel,
  causalLineChanges,
  textWorkspaceModel,
  workspaceReadingCache,
  textWindowReading,
  openedTextOutcome,
} from "./workspace-text-cutover-fixtures.mjs";

test("file open routes through production text session and applies initial bounded reading", async () => {
  const [initModule, fileTree, fileSystem, runtimeModule, authority, results] =
    await Promise.all([
      importDist("app", "workspace", "init.js"),
      importDist("app", "workspace", "file-tree.js"),
      importDist("ports", "file-system.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
      importDist("app", "workspace", "workspace-text-results.js"),
    ]);
  const filePath = "/repo/notes.md";
  const openedBuffers = [];
  const observedBuffers = [];
  const model = initModule.createInitialModel("/repo", 120, 24, {
    titleSceneSeed: 0.5,
    jeditTheme: mockJeditTheme(),
    i18n: mockI18n(),
    entries: [
      {
        kind: fileSystem.FileEntryKinds.File,
        name: "notes.md",
        path: filePath,
      },
    ],
    nowMs: 100,
  });
  const productionTextSession = {
    openBuffer: async (request) => {
      openedBuffers.push(request);
      return openedTextOutcome("buffer:notes", "hello\nworld");
    },
    observeWindow: async (request) => {
      observedBuffers.push(request);
      return {
        kind: "observed",
        observed: {
          value: textWindowReading({
            readingId: "reading:notes",
            lines: ["hello", "world"],
          }),
        },
      };
    },
    observeCausalLineDiff: async (request) => ({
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
    }),
  };

  const [pendingModel, commands] = fileTree.updateTreeFromKey(
    { key: "enter" },
    model,
    () => 123,
    mockDeps({
      editorFile: {
        loadEditorFile: () => ({ lines: ["stale", "disk"], readOnly: false }),
        saveEditorFile: () => undefined,
      },
      productionTextSession,
    }),
  );
  const message = await commands[0]();

  assert.equal(
    pendingModel.textAuthority.kind,
    authority.WorkspaceTextAuthorityKinds.PendingOpen,
  );
  assert.equal(pendingModel.textRequestId, 1);
  assert.equal(message.type, "text-open-result");
  assert.equal(message.result.kind, results.WorkspaceTextResultKinds.Opened);
  assert.deepEqual(openedBuffers, [
    {
      bufferKey: filePath,
      initialText: "stale\ndisk",
      projectionPath: filePath,
      hostBasis: fileHostBasis("stale\ndisk"),
      atMs: 123,
    },
  ]);
  assert.deepEqual(observedBuffers, [
    {
      bufferId: "buffer:notes",
      basisHeadId: "head:test",
      byteRange: {
        startByte: { kind: "utf8-byte-offset", value: 0 },
        endByte: { kind: "utf8-byte-offset", value: 11 },
      },
      aperture: {
        cursorLine: 0,
        viewportLineCount: 24,
        beforeLines: 0,
        afterLines: 0,
        maxBytes: 1048576,
      },
      atMs: 123,
    },
  ]);

  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );
  const [openedModel] = runtime.update(message, pendingModel);

  assert.equal(
    openedModel.textAuthority.kind,
    authority.WorkspaceTextAuthorityKinds.Opened,
  );
  assert.equal(openedModel.textAuthority.bufferId, "buffer:notes");
  assert.equal(openedModel.textAuthority.cache.readingId, "reading:notes");
  assert.deepEqual(openedModel.editor.lines, ["hello", "world"]);
  assert.equal(openedModel.editor.dirty, false);
  assert.equal(openedModel.editor.readOnly, false);
});

test("opening a long file renders only the basis-pinned Echo window", async () => {
  const [initModule, fileTree, fileSystem, runtimeModule, authority] =
    await Promise.all([
      importDist("app", "workspace", "init.js"),
      importDist("app", "workspace", "file-tree.js"),
      importDist("ports", "file-system.js"),
      importDist("app", "workspace", "runtime.js"),
      importDist("app", "workspace", "workspace-text-authority.js"),
    ]);
  const filePath = "/repo/long.txt";
  const hostLines = Array.from({ length: 40 }, (_, index) => `line ${index}`);
  const productionTextSession = {
    openBuffer: async () => openedTextOutcome("buffer:long", hostLines.join("\n")),
    observeWindow: async () => ({
      kind: "observed",
      observed: {
        value: textWindowReading({
          readingId: "reading:long",
          lines: hostLines.slice(0, 24),
          totalLineCount: hostLines.length,
        }),
      },
    }),
  };
  const model = initModule.createInitialModel("/repo", 120, 24, {
    titleSceneSeed: 0.5,
    jeditTheme: mockJeditTheme(),
    i18n: mockI18n(),
    entries: [
      {
        kind: fileSystem.FileEntryKinds.File,
        name: "long.txt",
        path: filePath,
      },
    ],
    nowMs: 100,
  });

  const [pendingModel, commands] = fileTree.updateTreeFromKey(
    { key: "enter" },
    model,
    () => 123,
    mockDeps({
      editorFile: {
        loadEditorFile: () => ({ lines: hostLines, readOnly: false }),
        saveEditorFile: () => undefined,
      },
      productionTextSession,
    }),
  );
  const message = await commands[0]();
  const runtime = runtimeModule.createWorkspaceRuntime(
    mockRuntime({ productionTextSession }),
  );
  const [openedModel] = runtime.update(message, pendingModel);

  assert.equal(
    openedModel.textAuthority.kind,
    authority.WorkspaceTextAuthorityKinds.Opened,
  );
  assert.equal(openedModel.textAuthority.cache.coverage, "window");
  assert.deepEqual(openedModel.editor.lines, hostLines.slice(0, 24));
});

test("viewer renders production text from full reading cache instead of stale editor lines", async () => {
  const [viewerContent, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-content.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const model = {
    editor: {
      path: "/repo/notes.txt",
      lines: ["stale local line"],
      cursorRow: 0,
      cursorCol: 0,
      scrollRow: 0,
      scrollCol: 0,
      dirty: false,
      readOnly: false,
      mode: modeModule.EditorModes.Normal,
    },
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: false,
      cache: workspaceReadingCache({
        bufferId: "buffer:notes",
        readingId: "reading:fresh",
        lines: ["fresh Echo reading"],
      }),
    }),
    viewMode: "source",
    sourceHighlight: undefined,
    time: 0,
    jeditTheme: mockJeditTheme(),
    titleCamera: {
      angle: 0,
      angleTarget: 0,
      angleMotionId: 0,
      radius: 0,
      radiusTarget: 0,
      radiusMotionId: 0,
      position: [0, 2.65, 0],
      target: [0, 0.78, 0],
      eyeY: 2.65,
    },
    titleSceneSeed: 0,
    titleMeshes: {},
    sceneOverride: undefined,
    titleRenderMode: "braille",
    titleAsciiPalette: "dense",
  };

  const surface = viewerContent.renderViewer(model, 80, 16);
  const text = surfaceText(surface);

  assert.match(text, /fresh Echo reading/);
  assert.doesNotMatch(text, /stale local line/);
});

test("viewer renders a basis-tagged bounded projection instead of local editor text", async () => {
  const [viewerContent, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-content.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const localLines = Array.from({ length: 50 }, (_, index) => `local ${index}`);
  const model = projectedViewerModel(modeModule, authority, profile, localLines);

  const text = surfaceText(viewerContent.renderViewer(model, 80, 16));

  assert.match(text, /causal window/);
  assert.doesNotMatch(text, /local 24/);
});

test("viewer paints causal gutter evidence only for the rendered admitted head", async () => {
  const [viewerContent, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-content.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const cache = workspaceReadingCache({ lines: ["one", "two", "three"] });
  const opened = authority.openedWorkspaceTextAuthority({
    profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
    filePath: "/repo/notes.txt",
    bufferId: "buffer:notes",
    readOnly: false,
    dirty: false,
    cache, importHeadId: cache.textBasis.basisHeadId,
  });
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      lines: ["one", "two", "three"],
    }),
    jeditTheme: mockJeditTheme(),
    causalGutterBasis: { kind: "last-save" },
    textAuthority: {
      ...opened,
      durability: {
        ...opened.durability,
        lineChanges: causalLineChanges("head:test"),
      },
    },
  };

  const matching = surfaceText(viewerContent.renderViewer(model, 80, 16));
  const stale = surfaceText(viewerContent.renderViewer({
    ...model,
    textAuthority: {
      ...model.textAuthority,
      durability: {
        ...model.textAuthority.durability,
        lineChanges: causalLineChanges("head:stale"),
      },
    },
  }, 80, 16));
  const optimistic = surfaceText(viewerContent.renderViewer({
    ...model,
    textAuthority: { ...model.textAuthority, pendingIntentStatus: "predicted" },
  }, 80, 16));
  assert.match(matching, /2-\+│ two/);
  assert.match(stale, /2  │ two/);
  assert.doesNotMatch(stale, /2-\+│ two/);
  assert.match(optimistic, /2  │ two/);
  assert.doesNotMatch(optimistic, /2-\+│ two/);
});

test("viewer does not render local text when an opened authority has no projection", async () => {
  const [viewerContent, modeModule, authority, profile] = await Promise.all([
    importDist("app", "workspace", "viewer-content.js"),
    importDist("app", "workspace", "editor", "mode.js"),
    importDist("app", "workspace", "workspace-text-authority.js"),
    importDist("app", "text-runtime-profile.js"),
  ]);
  const model = {
    ...textWorkspaceModel(modeModule, authority, profile, {
      lines: ["unwitnessed local text"],
    }),
    jeditTheme: mockJeditTheme(),
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: profile.TEXT_RUNTIME_PROFILE_ECHO_HOSTED,
      filePath: "/repo/notes.txt",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: false,
    }),
  };

  const text = surfaceText(viewerContent.renderViewer(model, 80, 16));

  assert.doesNotMatch(text, /unwitnessed local text/);
});
