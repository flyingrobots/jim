export function mockI18n(overrides = {}) {
  return {
    locale: "en",
    localeLabel: "English",
    direction: "ltr",
    locales: [
      {
        locale: "en",
        label: "English",
        direction: "ltr",
      },
    ],
    t: (key, values) =>
      applyMockTranslationValues(
        overrides.translations?.[key] ?? "",
        values,
      ),
    setLocale: () => undefined,
    withLocale: (locale) => mockI18n({ ...overrides, locale }),
    ...overrides,
  };
}

function applyMockTranslationValues(template, values) {
  let result = template;
  for (const [key, value] of Object.entries(values ?? {})) {
    result = result.replace(`{${key}}`, String(value));
  }
  return result;
}

export function mockJeditTheme() {
  const workspace = {
    fg: "#f0f6fc",
    bg: "#0d1117",
  };
  const drawer = {
    fg: "#f0f6fc",
    bg: "#161b22",
  };
  const accent = {
    fg: "#58a6ff",
    bg: "#0d1117",
  };
  return {
    variables: new Map(),
    surface: {
      workspace,
      currentLine: drawer,
      drawer,
      header: drawer,
      footer: drawer,
    },
    cursor: {
      normal: {
        bg: "#58a6ff",
      },
      insert: accent,
    },
    chrome: {
      activeEdge: accent,
      titleLogo: accent,
      titleLogoShadow: workspace,
      titleSceneNear: workspace,
      titleSceneFar: workspace,
    },
    gutter: {
      normal: mockGutterTokens(workspace, accent),
      dimmed: mockGutterTokens(workspace, accent),
    },
    source: new Map(),
    sourceRoleMap: new Map(),
    markdown: new Map(),
  };
}

export function mockGutterTokens(background, accent) {
  return {
    background,
    lineNumber: background,
    currentLineNumber: accent,
    rule: accent,
    inserted: accent,
    modified: accent,
    deleted: accent,
    pending: accent,
    obstructed: accent,
  };
}

export { REPO_ROOT } from './dist-helpers.mjs';
