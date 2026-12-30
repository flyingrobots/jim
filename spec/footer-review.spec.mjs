import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, writeFileSync, readFileSync, symlinkSync, lstatSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openedHarness } from './workspace-echo-test-utils.mjs';
import { importDist, mockRuntime } from './workspace-helpers.mjs';
async function setup(overrides = {}) {
  const { createWorkspaceRuntime } = await importDist('app', 'workspace', 'runtime.js');
  const { BijouI18nAdapter } = await importDist('adapters', 'bijou-i18n-adapter.js');
  const { availableJeditThemes } = await importDist('ui', 'jedit-themes.js');
  const deps = mockRuntime();
  deps.initialModel.i18n = new BijouI18nAdapter();
  deps.initialModel.jeditTheme = availableJeditThemes()[0];
  const runtime = createWorkspaceRuntime(deps);
  return { runtime, model: { ...runtime.init()[0], ...overrides } };
}
const line = (surface, y) => Array.from({ length: surface.width }, (_, x) => surface.get(x, y).char).join('');
/** Opens /repo/notes.md with the shipped catalogue and reads the focused footer row off the rendered workspace. */
async function openedFooter() {
  const { BijouI18nAdapter } = await importDist('adapters', 'bijou-i18n-adapter.js');
  const app = await openedHarness({ i18n: new BijouI18nAdapter() });
  const press = async (...keys) => {
    for (const key of keys) await app.runAll(await app.key(key));
  };
  return { app, press, focusedRow: () => app.renderWorkspaceText().split('\n').at(-2) ?? '' };
}
test('RTL footer layouts align local identity logically and preserve literal paths', async () => {
  const { runtime, model } = await setup({ columns: 100, rows: 24 });
  for (const footerLayout of ['focused', 'per-pane', 'compact']) {
    const rtl = { ...model, footerLayout, i18n: model.i18n.withLocale('ar') };
    const surface = runtime.view(rtl);
    const row = rtl.rows - (footerLayout === 'compact' ? 1 : 2);
    const badge = Array.from({ length: 100 }, (_, x) => x).find(
      (x) => surface.get(x, row).bg === model.jeditTheme.cursor.normal.bg,
    );
    assert.ok(badge > 40, `${footerLayout}: badge ${badge}`);
    assert.ok(line(surface, row).trimEnd().endsWith('/repo'));
    if (footerLayout !== 'compact') {
      assert.ok(line(surface, 23).trimEnd().endsWith('/repo'));
    }
  }
});
test('Shrinking the source viewport keeps its bottom cursor visible and refreshes highlighting', async () => {
  const editor = {
    path: '/repo/main.ts',
    lines: Array.from({ length: 50 }, () => 'line'),
    mode: 'normal',
    dirty: false,
    readOnly: false,
    cursorRow: 10,
    cursorCol: 0,
    scrollRow: 0,
    scrollCol: 0,
  };
  const { runtime, model } = await setup({
    columns: 100,
    rows: 16,
    footerLayout: 'compact',
    editor,
    settingsOpen: true,
    settingsFocusIndex: 4,
  });
  const [next, commands] = runtime.update({ type: 'key', key: 'right' }, model);
  const { editorViewport } = await importDist('app', 'workspace', 'viewport.js');
  assert.ok(next.editor.cursorRow - next.editor.scrollRow < editorViewport(next).height);
  assert.equal(next.sourceHighlightLoading, true);
  assert.ok(commands.length > 0);
});
test('A dangling jimrc link is preserved and refuses a save', async () => {
  const { createFooterPreferences } = await importDist('adapters', 'footer-preferences.js');
  const root = mkdtempSync(join(tmpdir(), 'jim-prefs-review-'));
  const path = join(root, '.jimrc');
  symlinkSync(join(root, 'missing'), path);
  assert.equal(createFooterPreferences(path).saveLayout('compact').ok, false);
  assert.ok(lstatSync(path).isSymbolicLink());
  unlinkSync(path);
  writeFileSync(path, '{"leader":" "}');
  assert.equal(createFooterPreferences(path).saveLayout('compact').ok, true);
  assert.equal(JSON.parse(readFileSync(path, 'utf8')).leader, ' ');
});
test('The footer renders the leader-capture hint while Settings captures a key', async () => {
  const { settingsRows } = await importDist('app', 'workspace', 'settings.js');
  const { runtime, model } = await setup({ columns: 100, rows: 24, settingsOpen: true });
  const capturing = {
    ...model,
    leaderCaptureActive: true,
    settingsFocusIndex: settingsRows(model).findIndex((row) => row.id === 'leader'),
  };
  const surface = runtime.view(capturing);
  const footer = [line(surface, 22), line(surface, 23)].join('\n');
  assert.ok(footer.includes(model.i18n.t('settings.rows.leader.capture')), footer);
  const idle = runtime.view({ ...capturing, leaderCaptureActive: false });
  const idleFooter = [line(idle, 22), line(idle, 23)].join('\n');
  assert.ok(!idleFooter.includes(model.i18n.t('settings.rows.leader.capture')), idleFooter);
});
test('The focused footer row names the editor mode through Insert, the Markdown preview and back to Normal', async () => {
  const { press, focusedRow } = await openedFooter();
  assert.match(focusedRow(), /^NORMAL \/repo\/notes\.md\s+1:1$/);
  await press('i');
  assert.match(focusedRow(), /^INSERT \/repo\/notes\.md\s+1:1$/);
  await press('escape', 'f3');
  assert.match(focusedRow(), /^PREVIEW \/repo\/notes\.md\s+1:1$/);
  await press('f3');
  assert.match(focusedRow(), /^NORMAL \/repo\/notes\.md\s+1:1$/);
});
test('A pending operator shows beside the mode until Escape cancels it', async () => {
  const { press, focusedRow } = await openedFooter();
  for (const operator of ['c', 'd', 'y', 'g']) {
    await press(operator);
    assert.match(focusedRow(), new RegExp(`^NORMAL ${operator} /repo/notes\\.md\\s+1:1$`));
    await press('escape');
    assert.match(focusedRow(), /^NORMAL \/repo\/notes\.md\s+1:1$/);
  }
});
test('While Settings owns focus the focused row names the setting, not the editor mode or cursor', async () => {
  const { settingsRows } = await importDist('app', 'workspace', 'settings.js');
  const { app, press, focusedRow } = await openedFooter();
  await press('l', 'l', 'l');
  assert.match(focusedRow(), /^NORMAL \/repo\/notes\.md\s+1:4$/);
  await press('f2');
  const setting = settingsRows(app.model)[app.model.settingsFocusIndex];
  assert.ok(focusedRow().startsWith(`SETTINGS ${setting.label} `), focusedRow());
  assert.doesNotMatch(focusedRow(), /NORMAL|1:4/);
  await press('escape');
  assert.match(focusedRow(), /^NORMAL \/repo\/notes\.md\s+1:4$/);
});
test('Filename clipping never keeps part of a grapheme cluster', async () => {
  const { clipFooterIdentity } = await importDist('ui', 'footer-layout-view.js');
  assert.equal(clipFooterIdentity('ABe\u0301Z', 2), '…Z');
  assert.equal(clipFooterIdentity('AB👩‍💻Z', 3), '…Z');
});
/** Counts the text handed to grapheme segmentation and to Array#join while `run` executes. */
function countTextWork(run) {
  const { segment } = Intl.Segmenter.prototype;
  const { join: joinArray } = Array.prototype;
  const work = { segmentedUnits: 0, joinedElements: 0 };
  Intl.Segmenter.prototype.segment = function countedSegment(text) {
    work.segmentedUnits += text.length;
    return segment.call(this, text);
  };
  Array.prototype.join = function countedJoin(separator) {
    work.joinedElements += this.length;
    return joinArray.call(this, separator);
  };
  try {
    return { result: run(), ...work };
  } finally {
    Intl.Segmenter.prototype.segment = segment;
    Array.prototype.join = joinArray;
  }
}
test('Clipping a long filename scans it a fixed number of times', async () => {
  const { clipFooterIdentity } = await importDist('ui', 'footer-layout-view.js');
  const identity = 'x'.repeat(3000);
  const work = countTextWork(() => clipFooterIdentity(identity, 20));
  assert.equal(work.result, `…${'x'.repeat(19)}`);
  const fullScans = 3;
  assert.ok(work.segmentedUnits <= fullScans * identity.length, `segmented ${work.segmentedUnits} code units`);
  assert.ok(work.joinedElements <= identity.length, `joined ${work.joinedElements} elements`);
});
test('Filename clipping keeps the longest suffix that fits behind the ellipsis', async () => {
  const { clipFooterIdentity } = await importDist('ui', 'footer-layout-view.js');
  for (const [identity, width, expected] of [
    ['abcdef', 0, ''],
    ['abcdef', 1, '…'],
    ['abcdef', 6, 'abcdef'],
    ['abcdefg', 6, '…cdefg'],
    ['ab漢字cd', 5, '…字cd'],
    ['ab漢字cd', 4, '…cd'],
    ['/repo/dir/\u001b[31mred\u001b[0m.txt', 11, '…ir/red.txt'],
    ['/repo/dir/\u001b[31mred\u001b[0m.txt', 7, '…ed.txt'],
    ['/repo/dir/\u001b]8;;https://example.test/a-long-address\u0007notes.txt\u001b]8;;\u0007', 14, '…dir/notes.txt'],
    ['/repo/dir/\u001b]8;;https://example.test/a-long-address\u001b\\notes.txt\u001b]8;;\u001b\\', 9, '…otes.txt'],
  ]) {
    assert.equal(clipFooterIdentity(identity, width), expected, `${identity} at ${width}`);
  }
});
