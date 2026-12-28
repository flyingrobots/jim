import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { importDist } from './workspace-helpers.mjs';

const { fileSearchCursorAtColumn, renderFileSearchInput } = await importDist('ui', 'file-search-input.js');
const { availableJeditThemes } = await importDist('ui', 'jedit-themes.js');

test('Files window keeps complete glyphs at a scrolled caret and maps clicks to scalar indices', () => {
  const options = {
    width: 6, label: '/', placeholder: '', focused: true, theme: availableJeditThemes()[0],
    state: { input: 'xxxxx界e\u0301🦀z', cursorIndex: 8 },
  };
  const row = renderFileSearchInput(options);
  assert.equal(row.get(1, 0).char, '界');
  assert.equal(row.get(3, 0).char, 'e\u0301');
  assert.equal(row.get(4, 0).char, '🦀');
  assert.ok(row.get(4, 0).modifiers.includes('underline'));
  assert.equal(fileSearchCursorAtColumn(options, 1), 5);
  assert.equal(fileSearchCursorAtColumn(options, 4), 8);
  assert.equal(fileSearchCursorAtColumn(options, 6), 9);
});

test('long Files paste renders and hit-tests the tail without stalling', () => {
  const exercise = `
    import assert from 'node:assert/strict';
    import { fileSearchCursorAtColumn, renderFileSearchInput } from './dist/ui/file-search-input.js';
    import { availableJeditThemes } from './dist/ui/jedit-themes.js';
    const input = 'a'.repeat(200000) + 'xyz';
    const options = {
      width: 80, label: '/', placeholder: '', focused: true, theme: availableJeditThemes()[0],
      state: { input, cursorIndex: input.length },
    };
    const row = renderFileSearchInput(options);
    assert.equal(row.get(78, 0).char, 'z');
    assert.ok(row.get(79, 0).modifiers.includes('underline'));
    assert.equal(fileSearchCursorAtColumn(options, 79), input.length);
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', exercise], {
    cwd: new URL('..', import.meta.url), timeout: 3000, killSignal: 'SIGKILL', encoding: 'utf8',
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr);
});
