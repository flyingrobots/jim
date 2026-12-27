import test from "node:test";
import { mockGutterTokens } from "./workspace-helpers.mjs";

function editEntries(fileSystem) {
  return [
    {
      kind: fileSystem.FileEntryKinds.Parent,
      name: "..",
      path: "/repo/..",
    },
    {
      kind: fileSystem.FileEntryKinds.Directory,
      name: "src",
      path: "/repo/src",
    },
    {
      kind: fileSystem.FileEntryKinds.File,
      name: "README.md",
      path: "/repo/README.md",
    },
    {
      kind: fileSystem.FileEntryKinds.File,
      name: "package.json",
      path: "/repo/package.json",
    },
  ];
}

function parentEntry(fileSystem, path) {
  return {
    kind: fileSystem.FileEntryKinds.Parent,
    name: "..",
    path,
  };
}

function directoryEntry(fileSystem, name, path) {
  return {
    kind: fileSystem.FileEntryKinds.Directory,
    name,
    path,
  };
}

function fileEntry(fileSystem, name, path) {
  return {
    kind: fileSystem.FileEntryKinds.File,
    name,
    path,
  };
}

function workspaceRenderTheme() {
  const workspace = token("#f0f6fc", "#0d1117");
  const drawer = token("#c9d1d9", "#161b22");
  const footer = token("#c9d1d9", "#0b1016");
  const normal = token("#0d1117", "#58a6ff");
  const insert = token("#0d1117", "#7ee787");
  const edge = { ...token("#58a6ff", "#0d1117"), char: "│" };

  return {
    name: "test",
    mode: "dark",
    familyName: "test",
    variantSource: "authored",
    variables: new Map(),
    source: new Map(),
    sourceRoleMap: new Map(),
    markdown: new Map(),
    surface: {
      workspace,
      currentLine: workspace,
      drawer,
      header: footer,
      footer,
    },
    cursor: {
      normal,
      insert,
    },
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
  editEntries,
  parentEntry,
  directoryEntry,
  fileEntry,
  workspaceRenderTheme,
};
