import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';

const MODULE_PATH = path.join(REPO_ROOT, 'dist', 'ui', 'markdown-preview.js');
const THEME_BUILDER_PATH = path.join(REPO_ROOT, 'dist', 'ui', 'theme-builder.js');
const JEDIT_THEME_PATH = path.join(REPO_ROOT, 'dist', 'ui', 'jedit-theme.js');

async function loadMarkdownPreviewModules() {
  await ensureDistBuilt();

  return {
    preview: await import(pathToFileURL(MODULE_PATH).href),
    themeBuilder: await import(pathToFileURL(THEME_BUILDER_PATH).href),
    jeditTheme: await import(pathToFileURL(JEDIT_THEME_PATH).href),
  };
}

test('markdown preview classifies headings, list markers, quotes, inline code, and code fences', async () => {
  const { preview } = await loadMarkdownPreviewModules();

  const lines = preview.previewMarkdownLines([
    '# Title',
    '- item with `code`',
    '> quoted',
    '```ts',
    'const answer = 42;',
    '```',
  ].join('\n'));

  assert.deepEqual(lines, [
    {
      kind: 'heading-strong',
      segments: [{ text: 'Title', tone: 'heading-strong' }],
    },
    {
      kind: 'list',
      segments: [
        { text: '• ', tone: 'list-marker' },
        { text: 'item with ', tone: 'body' },
        { text: 'code', tone: 'inline-code' },
      ],
    },
    {
      kind: 'quote',
      segments: [
        { text: '│ ', tone: 'quote-marker' },
        { text: 'quoted', tone: 'quote-text' },
      ],
    },
    {
      kind: 'code',
      segments: [{ text: 'const answer = 42;', tone: 'code' }],
    },
  ]);
});

test('markdown preview paints headings and code blocks with distinct tokens', async () => {
  const { preview, themeBuilder, jeditTheme } = await loadMarkdownPreviewModules();
  const { createSurface } = await import('@flyingrobots/bijou');
  const headingColor = themeBuilder.rgb(191, 40, 140);
  const codeForeground = themeBuilder.rgb(220, 230, 240);
  const codeBackground = themeBuilder.rgb(24, 31, 42);
  const theme = themeBuilder.defineJeditTheme('markdown-preview-spec', (draft) => {
    draft.markdown.headingStrong.foregroundColor = headingColor;
    draft.markdown.headingStrong.modifiers = [jeditTheme.JEDIT_TEXT_MODIFIER.Underline];
    draft.markdown.code.foregroundColor = codeForeground;
    draft.markdown.code.backgroundColor = codeBackground;
  });

  const surface = createSurface(24, 2, { char: ' ', empty: false });
  preview.paintMarkdownPreview(surface, {
    text: '# Title\n```ts\nconst answer = 42;\n```',
    scrollRow: 0,
    x: 0,
    y: 0,
    width: 24,
    height: 2,
    theme,
  });

  const headingCell = surface.get(0, 0);
  assert.equal(headingCell.fg, headingColor.hex);
  assert.deepEqual(headingCell.modifiers, [jeditTheme.JEDIT_TEXT_MODIFIER.Underline]);

  const codeCell = surface.get(0, 1);
  assert.equal(codeCell.fg, codeForeground.hex);
  assert.equal(codeCell.bg, codeBackground.hex);
});

const BODY_COLOR = [201, 202, 203];
const INLINE_CODE_COLOR = [41, 142, 243];

async function paintBodyAndInlineCode(text, width) {
  const { preview, themeBuilder } = await loadMarkdownPreviewModules();
  const { createSurface } = await import('@flyingrobots/bijou');
  const body = themeBuilder.rgb(...BODY_COLOR);
  const inlineCode = themeBuilder.rgb(...INLINE_CODE_COLOR);
  const theme = themeBuilder.defineJeditTheme('markdown-columns-spec', (draft) => {
    draft.markdown.body.foregroundColor = body;
    draft.markdown.inlineCode.foregroundColor = inlineCode;
  });
  const surface = createSurface(width + 1, 1, { char: '.', empty: false });
  preview.paintMarkdownPreview(surface, { text, scrollRow: 0, x: 0, y: 0, width, height: 1, theme });

  const tones = new Map([[body.hex, 'body'], [inlineCode.hex, 'code']]);
  return Array.from({ length: surface.width }, (_, column) => {
    const cell = surface.get(column, 0);
    return [cell.char, tones.get(cell.fg) ?? 'page'];
  });
}

const DISPLAY_COLUMN_CASES = [
  {
    name: 'a wide grapheme takes two columns before inline code',
    text: '漢`X`',
    width: 4,
    cells: [['漢', 'body'], ['', 'body'], ['X', 'code'], ['.', 'page'], ['.', 'page']],
  },
  {
    name: 'a combining grapheme takes one column before inline code',
    text: 'e\u0301`Y`',
    width: 3,
    cells: [['e\u0301', 'body'], ['Y', 'code'], ['.', 'page'], ['.', 'page']],
  },
  {
    name: 'wide inline code moves the body text after it by two columns',
    text: 'a`漢`b',
    width: 4,
    cells: [['a', 'body'], ['漢', 'code'], ['', 'code'], ['b', 'body'], ['.', 'page']],
  },
  {
    name: 'a wide grapheme that exactly fits the edge is kept whole',
    text: 'a`漢`b',
    width: 3,
    cells: [['a', 'body'], ['漢', 'code'], ['', 'code'], ['.', 'page']],
  },
  {
    name: 'a wide grapheme cut by the edge ends the row, so later text cannot take its column',
    text: 'a漢`X`',
    width: 2,
    cells: [['a', 'body'], [' ', 'body'], ['.', 'page']],
  },
  {
    name: 'a tab expands without losing the text after it',
    text: 'a\tb`X`',
    width: 6,
    cells: [['a', 'body'], [' ', 'body'], [' ', 'body'], ['b', 'body'], ['X', 'code'], ['.', 'page'], ['.', 'page']],
  },
  {
    name: 'control bytes and zero-width characters take no column',
    text: 'a\u0007\u200bb`X`',
    width: 4,
    cells: [['a', 'body'], ['b', 'body'], ['X', 'code'], ['.', 'page'], ['.', 'page']],
  },
];

for (const { name, text, width, cells } of DISPLAY_COLUMN_CASES) {
  test(`markdown preview display columns: ${name}`, async () => {
    assert.deepEqual(await paintBodyAndInlineCode(text, width), cells);
  });
}
