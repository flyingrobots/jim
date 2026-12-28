import assert from "node:assert/strict";
import test from "node:test";
import { importDist, mockDeps, mockI18n, mockKeyBindingContext, mockTitleScreenModel, surfaceText } from "./workspace-helpers.mjs";

test("startup file modal enter opens the selected file through production text authority", async () => {
  const [keyBindings, titleScreen, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("ports", "file-system.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    cwd: "/repo",
    startupIntroComplete: true,
    startupFileModalOpen: true,
    startupFileDrawerProgress: 1,
    startupFileModalInput: "",
    startupFileModalSelectedIndex: 0,
    textRequestId: 0,
    textRuntimeProfile: "echoHosted",
    entries: [
      {
        kind: fileSystem.FileEntryKinds.File,
        name: "notes.md",
        path: "/repo/notes.md",
      },
    ],
  });

  const [opened, commands] = keyBindings.updateFromKey(
    { key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext({ deps: mockDeps() }),
  );

  assert.equal(opened.startupFileModalOpen, false);
  assert.equal(opened.textAuthority.kind, "pending-open");
  assert.equal(opened.textAuthority.filePath, "/repo/notes.md");
  assert.equal(commands.length, 1);
});

test("startup file modal navigation keeps the selected row bounded", async () => {
  const [keyBindings, titleScreen, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("ports", "file-system.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    startupIntroComplete: true,
    startupFileModalOpen: true,
    entries: [
      {
        kind: fileSystem.FileEntryKinds.File,
        name: "alpha.md",
        path: "/repo/alpha.md",
      },
      {
        kind: fileSystem.FileEntryKinds.File,
        name: "beta.md",
        path: "/repo/beta.md",
      },
    ],
  });

  const [down] = keyBindings.updateFromKey(
    { key: "down", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext(),
  );
  const [pastEnd] = keyBindings.updateFromKey(
    { key: "j", ctrl: false, alt: false, shift: false },
    down,
    mockKeyBindingContext(),
  );
  const [up] = keyBindings.updateFromKey(
    { key: "up", ctrl: false, alt: false, shift: false },
    pastEnd,
    mockKeyBindingContext(),
  );

  assert.equal(down.startupFileModalSelectedIndex, 1);
  assert.equal(pastEnd.startupFileModalSelectedIndex, 1);
  assert.equal(up.startupFileModalSelectedIndex, 0);
});

test("startup file modal opens directories without dismissing the modal", async () => {
  const [keyBindings, titleScreen, fileSystem] = await Promise.all([
    importDist("app", "workspace", "key-bindings.js"),
    importDist("ui", "title-screen.js"),
    importDist("ports", "file-system.js"),
  ]);
  const childEntry = {
    kind: fileSystem.FileEntryKinds.File,
    name: "child.md",
    path: "/repo/src/child.md",
  };
  const model = mockTitleScreenModel(titleScreen, {
    cwd: "/repo",
    startupIntroComplete: true,
    startupFileModalOpen: true,
    startupFileDrawerProgress: 1,
    startupFileModalInput: "src",
    entries: [
      {
        kind: fileSystem.FileEntryKinds.Directory,
        name: "src",
        path: "/repo/src",
      },
    ],
  });

  const [opened, commands] = keyBindings.updateFromKey(
    { key: "enter", ctrl: false, alt: false, shift: false },
    model,
    mockKeyBindingContext({
      deps: mockDeps({
        fileSystem: {
          loadEntries: () => [childEntry],
          describeDirectoryIssue: () => ({
            title: "test",
            message: "not implemented",
          }),
          dirname: () => "/repo",
          join: (...parts) => parts.join("/"),
          resolve: (...parts) => parts.join("/"),
        },
      }),
    }),
  );

  assert.equal(opened.cwd, "/repo/src");
  assert.deepEqual(opened.entries, [childEntry]);
  assert.equal(opened.startupFileModalOpen, true);
  assert.equal(opened.startupFileModalInput, "src");
  assert.deepEqual(commands, []);
});

test("startup file modal renders empty state without search no-match posture", async () => {
  const [viewer, titleScreen, themes, fileSystem] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("ui", "jedit-themes.js"),
    importDist("ports", "file-system.js"),
  ]);
  const base = {
    i18n: mockI18n(),
    jeditTheme: themes.availableJeditThemes()[0],
    startupIntroComplete: true,
    startupFileModalOpen: true,
    startupFileDrawerProgress: 1,
  };
  const emptyText = surfaceText(
    viewer.renderWorkspace(
      mockTitleScreenModel(titleScreen, {
        ...base,
        entries: [],
      }),
    ),
  );
  const seededInputText = surfaceText(
    viewer.renderWorkspace(
      mockTitleScreenModel(titleScreen, {
        ...base,
        startupFileModalInput: "z",
        entries: [
          {
            kind: fileSystem.FileEntryKinds.File,
            name: "notes.md",
            path: "/repo/notes.md",
          },
        ],
      }),
    ),
  );

  assert.match(emptyText, /No files in this directory/);
  assert.doesNotMatch(seededInputText, /No files match/);
  assert.match(seededInputText, /notes\.md/);
});

test("startup file modal does not override the small-terminal notice", async () => {
  const [viewer, titleScreen, themes, fileSystem] = await Promise.all([
    importDist("app", "workspace", "viewer.js"),
    importDist("ui", "title-screen.js"),
    importDist("ui", "jedit-themes.js"),
    importDist("ports", "file-system.js"),
  ]);
  const model = mockTitleScreenModel(titleScreen, {
    columns: 40,
    rows: 8,
    i18n: { direction: "ltr" },
    jeditTheme: themes.availableJeditThemes()[0],
    startupIntroComplete: true,
    startupFileModalOpen: true,
    startupFileDrawerProgress: 1,
    entries: [
      {
        kind: fileSystem.FileEntryKinds.File,
        name: "notes.md",
        path: "/repo/notes.md",
      },
    ],
  });
  const text = surfaceText(viewer.renderWorkspace(model));

  assert.match(text, /need at least/);
  assert.doesNotMatch(text, /Open file/);
});
