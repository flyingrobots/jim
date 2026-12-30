import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist, mockRuntime } from './workspace-helpers.mjs';

const WIDTHS = [60, 100];
const key = (value) => ({ type: 'key', key: value });

async function catalogue() {
  const { BijouI18nAdapter } = await importDist('adapters', 'bijou-i18n-adapter.js');
  const i18n = new BijouI18nAdapter();
  return i18n.locales.map(({ locale }) => i18n.withLocale(locale));
}

/** Opens Settings, walks to the Leader row and starts capturing a key. */
async function capturing(i18n, overrides) {
  const { createWorkspaceRuntime } = await importDist('app', 'workspace', 'runtime.js');
  const { availableJeditThemes } = await importDist('ui', 'jedit-themes.js');
  const { settingsRows } = await importDist('app', 'workspace', 'settings.js');
  const deps = mockRuntime();
  deps.initialModel.jeditTheme = availableJeditThemes()[0];
  deps.initialModel.i18n = i18n;
  const runtime = createWorkspaceRuntime(deps);
  let model = { ...runtime.init()[0], startupIntroComplete: true, rows: 24, ...overrides };
  model = runtime.update(key('f2'), model)[0];
  const leader = settingsRows(model).findIndex((row) => row.id === 'leader');
  for (let row = 0; row < leader; row += 1) model = runtime.update(key('down'), model)[0];
  const idle = model;
  model = runtime.update(key('enter'), model)[0];
  assert.equal(model.leaderCaptureActive, true);
  return { runtime, idle, model };
}
const line = (surface, y) => Array.from({ length: surface.width }, (_, x) => surface.get(x, y).char).join('');
const focusedRow = (model) => model.rows - (model.footerLayout === 'compact' ? 1 : 2);
const copy = (i18n) => ({
  mode: i18n.t('footer.mode.settings').toUpperCase(),
  full: i18n.t('settings.rows.leader.capture'),
  short: i18n.t('settings.rows.leader.capture_hint'),
});

test('Focused and per-pane footers show the whole capture hint beside the mode in every locale', async () => {
  for (const i18n of await catalogue()) {
    const { mode, full } = copy(i18n);
    for (const columns of WIDTHS) {
      for (const footerLayout of ['focused', 'per-pane']) {
        const { runtime, model } = await capturing(i18n, { columns, footerLayout });
        const footer = line(runtime.view(model), focusedRow(model));
        assert.ok(footer.includes(full), `${i18n.locale} ${columns} ${footerLayout}: ${footer}`);
        assert.ok(footer.includes(mode), `${i18n.locale} ${columns} ${footerLayout}: ${footer}`);
      }
    }
  }
});

test('The compact footer shows the capture hint, or its short form, whole beside the mode in every locale', async () => {
  for (const i18n of await catalogue()) {
    const { mode, full, short } = copy(i18n);
    for (const columns of WIDTHS) {
      const { runtime, model } = await capturing(i18n, { columns, footerLayout: 'compact' });
      const footer = line(runtime.view(model), focusedRow(model));
      assert.ok(footer.includes(full) || footer.includes(short), `${i18n.locale} ${columns}: ${footer}`);
      assert.ok(footer.includes(mode), `${i18n.locale} ${columns}: ${footer}`);
      if (columns === 100) assert.ok(footer.includes(full), `${i18n.locale}: ${footer}`);
    }
  }
});

test('Modified and pending counts never push the capture hint out of the compact footer', async () => {
  const { WorkspaceTextAuthorityKinds } = await importDist('app', 'workspace', 'workspace-text-authority.js');
  const { WorkspaceBufferIntentDurabilityKinds } = await importDist('app', 'workspace', 'workspace-buffer-durability.js');
  const { renderWorkspaceFooter, workspaceFooterPresentation } = await importDist('ui', 'workspace-chrome.js');
  const textAuthority = {
    kind: WorkspaceTextAuthorityKinds.Opened,
    bufferId: 'main',
    durability: { intent: { kind: WorkspaceBufferIntentDurabilityKinds.Pending } },
  };
  for (const i18n of await catalogue()) {
    const { full, short } = copy(i18n);
    const { model } = await capturing(i18n, { columns: 60, footerLayout: 'compact' });
    const footerPresentation = workspaceFooterPresentation({ ...model, textAuthority });
    const footer = line(
      renderWorkspaceFooter({ footerPresentation, i18n }, model.columns, model.jeditTheme.surface.footer),
      0,
    );
    assert.ok(footer.includes(full) || footer.includes(short), `${i18n.locale}: ${footer}`);
  }
});

test('The Settings drawer shows its whole capture hint in every locale', async () => {
  const { resolveSettingsDrawerWidth } = await importDist('ui', 'settings-drawer.js');
  const { WORKSPACE_BODY_TOP_OFFSET } = await importDist('app', 'workspace', 'viewport.js');
  for (const i18n of await catalogue()) {
    for (const columns of WIDTHS) {
      const { runtime, model } = await capturing(i18n, { columns });
      const surface = runtime.view(model);
      const inner = Array.from({ length: resolveSettingsDrawerWidth(columns) - 2 }, (_, x) => x + 1);
      const hintTop = WORKSPACE_BODY_TOP_OFFSET + 2;
      const hint = [hintTop, hintTop + 1].map((y) =>
        inner
          .map((x) => surface.get(x, y).char)
          .join('')
          .trim(),
      );
      assert.equal(hint.join(' ').trim(), copy(i18n).short, `${i18n.locale} ${columns}`);
    }
  }
});

test('The per-pane Settings segment returns to the drawer edge when no key is being captured', async () => {
  const { resolveSettingsDrawerWidth } = await importDist('ui', 'settings-drawer.js');
  const [i18n] = await catalogue();
  for (const columns of WIDTHS) {
    const { runtime, idle, model } = await capturing(i18n, { columns, footerLayout: 'per-pane' });
    const edge = resolveSettingsDrawerWidth(columns);
    const row = focusedRow(model);
    assert.equal(line(runtime.view(idle), row).indexOf('│'), edge);
    assert.ok(line(runtime.view(model), row).indexOf('│') > edge, 'capture borrows room from the next pane');
    const cancelled = runtime.update(key('escape'), model)[0];
    assert.equal(line(runtime.view(cancelled), row).indexOf('│'), edge);
  }
});
