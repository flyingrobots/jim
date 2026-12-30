import test from "node:test";
import { mockEditor, mockGutterTokens, mockTitleScreenModel } from "./workspace-helpers.mjs";

function byteOffset(value) {
  return { kind: "utf8-byte-offset", value };
}

const HOST_FINGERPRINT_A = Object.freeze({
  algorithm: "sha256",
  digest: "host-a",
  byteLength: 6,
});

const HOST_FINGERPRINT_B = Object.freeze({
  algorithm: "sha256",
  digest: "host-b",
  byteLength: 8,
});

function commandTextCache(text) {
  const textBasis = commandTextBasis(text);
  return {
    bufferId: "buffer:notes",
    readingId: "reading:command",
    textBasis,
    projection: {
      basisHeadId: textBasis.basisHeadId,
      byteRange: { startByte: 0, endByte: textBasis.byteRange.endByte.value },
      text,
      support: [],
    },
    lines: [text],
    coverage: "full",
    lineCount: 1,
    startLine: 0,
    returnedLineCount: 1,
    totalLineCount: 1,
    hasMoreBefore: false,
    hasMoreAfter: false,
    cursorLine: 0,
    viewportLineCount: 24,
    truncated: false,
  };
}

function commandTextBasisRequest(text) {
  const basis = commandTextBasis(text);
  return { basisHeadId: basis.basisHeadId, byteRange: basis.byteRange };
}

function commandTextBasis(text) {
  return {
    basisHeadId: "head:command",
    byteRange: {
      startByte: { kind: "utf8-byte-offset", value: 0 },
      endByte: { kind: "utf8-byte-offset", value: Buffer.byteLength(text, "utf8") },
    },
  };
}

function activeCommandLine(input) {
  return {
    active: true,
    input,
    cursorIndex: input.length,
    anchorCursorIndex: 0,
    selectedCompletionIndex: 0,
  };
}

function commandDispatchModel(titleScreen, editorMode, authority, input) {
  return mockTitleScreenModel(titleScreen, {
    editor: mockEditor(editorMode, {
      path: "/repo/notes.md",
      dirty: true,
    }),
    focusPane: "editor",
    textAuthority: authority.openedWorkspaceTextAuthority({
      profile: "echoHosted",
      filePath: "/repo/notes.md",
      bufferId: "buffer:notes",
      readOnly: false,
      dirty: true,
      cache: commandTextCache("local draft"),
    }),
    commandLine: activeCommandLine(input),
    // The rows shown wait behind a running highlight, so updates ask for no other.
    sourceHighlightLoading: true,
    sourceHighlightInFlightId: 1,
    sourceHighlightRequestId: 2,
  });
}

function editEntries(fileSystem) {
  return [
    {
      kind: fileSystem.FileEntryKinds.File,
      name: "README.md",
      path: "/repo/README.md",
    },
  ];
}

function commandLineRenderI18n() {
  return {
    locale: "en",
    localeLabel: "English",
    direction: "ltr",
    locales: [],
    t: (path) =>
      path === "footer.command.invalid"
        ? "Command not recognized; type :help for help"
        : path,
    setLocale: () => undefined,
    withLocale: () => commandLineRenderI18n(),
  };
}

function commandLineRenderTheme() {
  const workspace = token("#f0f6fc", "#0d1117");
  const footer = token("#c9d1d9", "#0b1016");
  const edge = { ...token("#58a6ff", "#0d1117"), char: "│" };
  return {
    name: "test",
    mode: "dark",
    familyName: "test",
    variantSource: "authored",
    variables: new Map([
      ["warning", { hex: "#ff5555", rgb: [255, 85, 85] }],
    ]),
    source: new Map(),
    sourceRoleMap: new Map(),
    markdown: new Map(),
    surface: {
      workspace,
      currentLine: workspace,
      drawer: footer,
      header: footer,
      footer,
    },
    cursor: { normal: workspace, insert: workspace },
    chrome: {
      activeEdge: edge,
      titleLogo: workspace,
      titleLogoShadow: workspace,
      titleSceneNear: workspace,
      titleSceneFar: workspace,
    },
    gutter: {
      normal: mockGutterTokens(workspace, edge),
      dimmed: mockGutterTokens(workspace, edge),
    },
  };
}

function token(fg, bg) {
  return {
    fg,
    bg,
    foregroundVariables: [],
    backgroundVariables: [],
  };
}

export {
  byteOffset,
  HOST_FINGERPRINT_A,
  HOST_FINGERPRINT_B,
  commandTextCache,
  commandTextBasisRequest,
  activeCommandLine,
  commandDispatchModel,
  editEntries,
  commandLineRenderI18n,
  commandLineRenderTheme,
};
