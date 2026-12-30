import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist, mockRuntime } from './workspace-helpers.mjs';

const LAYOUTS = ['focused', 'per-pane', 'compact'];
const DIRTY_EDITOR = {
  path: '/repo/main.ts',
  lines: ['x'],
  mode: 'normal',
  cursorRow: 0,
  cursorCol: 0,
  scrollRow: 0,
  scrollCol: 0,
  dirty: true,
  readOnly: false,
};
const FILTERING = { fileDrawerOpen: true, fileDrawerProgress: 1, focusPane: 'files', fileSearchEditing: true };

async function setup({ locale = 'en', ...overrides } = {}) {
  const { createWorkspaceRuntime } = await importDist('app', 'workspace', 'runtime.js');
  const { availableJeditThemes } = await importDist('ui', 'jedit-themes.js');
  const { BijouI18nAdapter } = await importDist('adapters', 'bijou-i18n-adapter.js');
  const deps = mockRuntime();
  deps.initialModel.jeditTheme = availableJeditThemes()[0];
  deps.initialModel.i18n = new BijouI18nAdapter().withLocale(locale);
  const runtime = createWorkspaceRuntime(deps);
  return { runtime, model: { ...runtime.init()[0], startupIntroComplete: true, ...overrides } };
}

/** Renders the footer for a model; `emphasis: false` is the control with no global emphasis. */
async function footer(model, { emphasis = true } = {}) {
  const { renderWorkspaceFooter, workspaceFooterPresentation } = await importDist('ui', 'workspace-chrome.js');
  const presentation = workspaceFooterPresentation(model);
  const footerPresentation = emphasis ? presentation : { ...presentation, globalEmphasis: [] };
  const surface = renderWorkspaceFooter(
    { footerPresentation, i18n: model.i18n, commandLine: model.commandLine },
    model.columns,
    model.jeditTheme.surface.footer,
  );
  const rows = Array.from({ length: surface.height }, (_, y) =>
    Array.from({ length: surface.width }, (_, x) => surface.get(x, y)),
  );
  return { rows, presentation };
}
const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const textOf = (cells) => cells.map((cell) => cell.char).join('');

/** The runs of cells painted with the normal token, as [first column, text]. */
function emphasizedRuns(cells, { normalToken, activeToken }) {
  const runs = [];
  let previous = -2;
  cells.forEach((cell, x) => {
    if (cell.fg !== normalToken.fg || cell.bg === activeToken.bg) return;
    if (x === previous + 1) runs.at(-1)[1] += cell.char;
    else runs.push([x, cell.char]);
    previous = x;
  });
  return runs;
}

test('Filter text that repeats the modified count keeps its own cells and cursor', async () => {
  const { fileFilterPromptWidth, fileFilterPromptX } = await importDist('ui', 'workspace-file-filter-prompt.js');
  for (const locale of ['en', 'ar']) {
    for (const columns of [30, 60, 100]) {
      for (const footerLayout of LAYOUTS) {
        const { runtime, model } = await setup({ locale, columns, footerLayout, ...FILTERING, editor: DIRTY_EDITOR });
        const count = model.i18n.t('footer.status.modified_count', { count: 1 });
        for (const input of [count, `${'x'.repeat(columns / 2 + 2)}${count}`]) {
          const typed = { ...model, fileSearch: { input, cursorIndex: Array.from(input).length } };
          const home = runtime.update({ type: 'key', key: 'home' }, typed)[0];
          assert.equal(home.fileSearch.cursorIndex, 0);
          const from = fileFilterPromptX(home);
          const query = (rows) => rows[0].slice(from, from + fileFilterPromptWidth(home));
          const painted = query((await footer(home)).rows);
          assert.deepEqual(
            painted,
            query((await footer(home, { emphasis: false })).rows),
            `${locale} ${columns} ${footerLayout} ${input}`,
          );
          assert.equal(painted[1].bg, model.jeditTheme.cursor.insert.bg, 'the cursor sits on the first query cell');
        }
      }
    }
  }
});

test('The modified count keeps its emphasis beside a filter that repeats it', async () => {
  for (const locale of ['en', 'ar']) {
    const { model } = await setup({ locale, columns: 100, footerLayout: 'compact', ...FILTERING, editor: DIRTY_EDITOR });
    const count = model.i18n.t('footer.status.modified_count', { count: 1 });
    const { rows, presentation } = await footer({ ...model, fileSearch: { input: count, cursorIndex: 0 } });
    const width = Array.from(GRAPHEMES.segment(count)).length;
    const start = locale === 'ar' ? 2 : model.columns - width;
    const cells = rows[0].slice(start, start + width);
    assert.equal(textOf(cells), count);
    assert.ok(
      cells.every((cell) => cell.fg === presentation.normalToken.fg && cell.bg === presentation.normalToken.bg),
      locale,
    );
  }
});

test('File and workspace names that repeat the modified count stay muted in every layout and direction', async () => {
  for (const locale of ['en', 'ar']) {
    for (const footerLayout of LAYOUTS) {
      const { model } = await setup({ locale, columns: 120, footerLayout });
      const count = model.i18n.t('footer.status.modified_count', { count: 1 });
      const flag = model.i18n.t('footer.status.modified');
      const { rows, presentation } = await footer({
        ...model,
        workspaceRoot: `/work/${count}`,
        editor: { ...DIRTY_EDITOR, path: `/repo/${count}.md` },
      });
      const label = `${locale} ${footerLayout}`;
      const status = rows.at(-1);
      const shown = textOf(status);
      assert.notEqual(shown.indexOf(count), shown.lastIndexOf(count), `${label} shows the name and the count`);
      const countColumn = locale === 'ar' ? shown.indexOf(count) : shown.lastIndexOf(count);
      const emphasized = emphasizedRuns(status, presentation);
      const summary = emphasized.filter(([, text]) => text !== flag);
      assert.deepEqual(summary, [[countColumn, count]], label);
    }
  }
});

test('A previewed file named like its read-only notice leaves the emphasis on the notice', async () => {
  const { model } = await setup({ columns: 100, footerLayout: 'per-pane', fileDrawerOpen: true, fileDrawerProgress: 1 });
  const notice = model.i18n.t('footer.status.read_only');
  const { rows, presentation } = await footer({
    ...model,
    focusPane: 'files',
    fileExplorerPreview: { entry: { kind: 'file', name: `${notice}.txt`, path: `/repo/${notice}.txt` } },
  });
  const shown = textOf(rows[0]);
  assert.notEqual(shown.indexOf(notice), shown.lastIndexOf(notice));
  assert.deepEqual(emphasizedRuns(rows[0], presentation), [[shown.lastIndexOf(notice), notice]]);
});

test('A clipped summary emphasizes only the part of the count that is still visible', async () => {
  for (const footerLayout of LAYOUTS) {
    const { model } = await setup({ columns: 16, footerLayout, editor: DIRTY_EDITOR });
    const { rows, presentation } = await footer(model);
    const [column, text] = emphasizedRuns(rows.at(-1), presentation).at(-1);
    assert.equal(column + text.length, model.columns, footerLayout);
    assert.ok('1 modified'.startsWith(text) && text.length > 1, `${footerLayout}: ${text}`);
  }
});

test('Pending and modified counts are emphasized where the summary shows them', async () => {
  const textAuthority = await pendingTextAuthority();
  for (const footerLayout of LAYOUTS) {
    for (const dirty of [false, true]) {
      const { model } = await setup({ columns: 100, footerLayout, workspaceRoot: '/work/1 pending' });
      const { rows, presentation } = await footer({ ...model, textAuthority, editor: { ...DIRTY_EDITOR, dirty } });
      const shown = textOf(rows.at(-1));
      const counts = ['modified_count', 'pending_count'].map((key) => model.i18n.t(`footer.status.${key}`, { count: 1 }));
      const expected = (dirty ? counts : counts.slice(1)).map((count) => [shown.lastIndexOf(count), count]);
      const summary = emphasizedRuns(rows.at(-1), presentation).slice(-expected.length);
      assert.deepEqual(summary, expected, `${footerLayout} dirty=${dirty}`);
    }
  }
});

test('The modified flag is emphasized beside the mode, and a clean buffer leaves its zero count muted', async () => {
  for (const footerLayout of LAYOUTS) {
    const { model } = await setup({ columns: 100, footerLayout, workspaceRoot: '/work' });
    const flag = model.i18n.t('footer.status.modified');
    const dirty = await footer({ ...model, editor: DIRTY_EDITOR });
    assert.ok(emphasizedRuns(dirty.rows[0], dirty.presentation).some(([, text]) => text === flag), footerLayout);

    const clean = await footer({ ...model, editor: { ...DIRTY_EDITOR, dirty: false } });
    assert.match(textOf(clean.rows.at(-1)), /0 modified/);
    assert.deepEqual(emphasizedRuns(clean.rows.at(-1), clean.presentation), [], footerLayout);
  }
});

test('A right-to-left summary too wide for its space leaves the filter beside it alone', async () => {
  const { fileFilterPromptWidth, fileFilterPromptX } = await importDist('ui', 'workspace-file-filter-prompt.js');
  const textAuthority = await pendingTextAuthority();
  const { model } = await setup({ locale: 'fa', columns: 45, footerLayout: 'compact', ...FILTERING, editor: DIRTY_EDITOR });
  const filtering = { ...model, textAuthority, fileSearch: { input: 'notes', cursorIndex: 0 } };
  const from = fileFilterPromptX(filtering);
  const filterCells = ({ rows }) => rows[0].slice(from, from + fileFilterPromptWidth(filtering));

  assert.deepEqual(filterCells(await footer(filtering)), filterCells(await footer(filtering, { emphasis: false })));
});

async function pendingTextAuthority() {
  const { WorkspaceTextAuthorityKinds } = await importDist('app', 'workspace', 'workspace-text-authority.js');
  const { WorkspaceBufferIntentDurabilityKinds } = await importDist('app', 'workspace', 'workspace-buffer-durability.js');
  return {
    kind: WorkspaceTextAuthorityKinds.Opened,
    bufferId: 'main',
    durability: { intent: { kind: WorkspaceBufferIntentDurabilityKinds.Pending } },
  };
}

test('A workspace name holding a hyperlink sequence shows its visible text and leaves the count alone', async () => {
  const name = '\u001b]8;;mailto:a@b.c\u001b\\notes\u001b]8;;\u001b\\';
  for (const locale of ['en', 'ar']) {
    for (const footerLayout of LAYOUTS) {
      const { model } = await setup({ locale, columns: 100, footerLayout, workspaceRoot: `/work/${name}` });
      const count = model.i18n.t('footer.status.modified_count', { count: 1 });
      const { rows, presentation } = await footer({ ...model, editor: DIRTY_EDITOR });
      const label = `${locale} ${footerLayout}`;
      assert.doesNotMatch(textOf(rows.at(-1)), /8;;|mailto/, label);
      assert.ok(emphasizedRuns(rows.at(-1), presentation).some(([, text]) => text === count), label);
    }
  }
});
