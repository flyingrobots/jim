import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist, mockEditor, mockTitleScreenModel } from './workspace-helpers.mjs';
import { activeCommandLine, commandLineRenderI18n, commandLineRenderTheme } from './workspace-command-line-fixtures.mjs';

const { renderWorkspace } = await importDist('app', 'workspace', 'viewer.js');
const title = await importDist('ui', 'title-screen.js');
const mode = await importDist('app', 'workspace', 'editor', 'mode.js');

function prompt(commandLine, footerVisible) {
  const model = mockTitleScreenModel(title, {
    columns: 120, rows: 14, editor: mockEditor(mode), focusPane: 'editor', footerVisible,
    i18n: commandLineRenderI18n(), jeditTheme: commandLineRenderTheme(), commandLine,
  });
  const surface = renderWorkspace(model);
  const row = model.rows - (footerVisible ? 2 : 1);
  return Array.from({ length: surface.width }, (_, x) => surface.get(x, row));
}

for (const visible of [true, false]) {
  test(`long command follows the insertion point with footerVisible=${visible}`, () => {
    const input = 'e /workspace/' + 'a'.repeat(140) + '/tail.txt';
    const command = activeCommandLine(input);
    const end = prompt(command, visible);
    assert.equal(end[0].char, ':');
    assert.ok(end.map(cell => cell.char).join('').includes('/tail.txt'));
    assert.ok(end.at(-1).modifiers?.includes('underline'));
    const left = prompt({ ...command, cursorIndex: input.length - 1 }, visible);
    assert.equal(left.at(-1).char, 't');
    assert.ok(left.at(-1).modifiers?.includes('underline'));
    const home = prompt({ ...command, cursorIndex: 0 }, visible);
    assert.equal(home[1].char, 'e');
    assert.ok(home[1].modifiers?.includes('underline'));
  });
}

test('invalid command keeps a complete wide cursor after astral and combining characters', () => {
  const input = 'x'.repeat(150) + '🦀e\u0301界';
  const cells = prompt({
    ...activeCommandLine(input), cursorIndex: input.length - 1, dispatchPosture: { kind: 'invalid', input },
  }, true);
  assert.deepEqual(cells.slice(-5).map(cell => cell.char), ['🦀', '', 'e\u0301', '界', '']);
  assert.ok(cells.at(-2).modifiers?.includes('underline'));
  assert.equal(cells.at(-2).bg, '#ff5555');
});
