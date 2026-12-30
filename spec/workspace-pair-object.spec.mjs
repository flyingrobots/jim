import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import * as echo from '../web-demo/vendor/echo/warp_wasm.js';
import { importDist, mockEditor } from './workspace-helpers.mjs';
import { openedHarness } from './workspace-text-boundaries-fixtures.mjs';

echo.initSync({ module: readFileSync(new URL('../web-demo/vendor/echo/warp_wasm_bg.wasm', import.meta.url)) });

async function runKeys(text, keys) {
  const { createWorkspaceProductionTextSession } = await importDist('adapters', 'workspace-production-text-session.js');
  const { createEchoWasmHost } = await importDist('adapters', 'web', 'echo-wasm-host.js');
  const edits = [];
  const host = createEchoWasmHost(echo, (_, result) => edits.push(result));
  const productionTextSession = createWorkspaceProductionTextSession(host);
  const harness = await openedHarness({ hostLines: text.split('\n'), productionTextSession });
  for (const key of keys) {
    await harness.runAll(await harness.key(key, { shift: key !== key.toLowerCase() }));
  }
  return { editor: harness.model.editor, edits };
}

async function resolveObject(text, cursorCol, request) {
  const [mode, textObjects] = await Promise.all([
    importDist('app', 'workspace', 'editor', 'mode.js'),
    importDist('app', 'workspace', 'vim-text-object-resolver.js'),
  ]);
  return textObjects.resolveVimTextObject({ editor: mockEditor(mode, { lines: [text], cursorCol }), ...request });
}

// Every bracket expectation in this file is what Vim 9.1 does with the same keys. Counted quotes differ: Jim refuses them.
for (const [keys, text, expected, removed] of [
  ['lll2di)', '((alpha))', '()', '(alpha)'],
  ['llld2i)', '((alpha))', '()', '(alpha)'],
  ['lll2da]', 'x[[alpha]]y', 'xy', '[[alpha]]'],
  ['llld2a]', 'x[[alpha]]y', 'xy', '[[alpha]]'],
  ['jl2da]', 'x[\n[a]\n]y', 'xy', '[\n[a]\n]'],
  // The cursor starts on the inner closing delimiter, then on the inner opening delimiter.
  ['$h2di)', '((abc))', '()', '(abc)'],
  ['l2di)', '((abc))', '()', '(abc)'],
  // Only pairs of the requested delimiter are counted.
  ['lll2di)', '([(a)])', '()', '[(a)]'],
  ['lll3di{', '{{{a}}}', '{}', '{{a}}'],
  ['lll2daB', 'x{{a}}y', 'xy', '{{a}}'],
  ['ll2dib', '((a))', '()', '(a)'],
  ['ll2di>', '<<a>>', '<>', '<a>'],
  // An operator count and a target count multiply, as they do for 2d3w.
  ['6l2d3i)', '((((((a))))))', '()', '(((((a)))))'],
]) {
  test(`${keys} selects the counted enclosing pair in ${JSON.stringify(text)}`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, [expected]);
    assert.equal(editor.register.text, removed);
  });
}

test('a counted pair yank captures the outer interior without editing', async () => {
  const { editor, edits } = await runKeys('((alpha))', 'lll2yi)');
  assert.deepEqual(edits, []);
  assert.equal(editor.register.text, '(alpha)');
});

for (const [keys, text] of [
  ['lll3di)', '((alpha))'],
  ['llld3i)', '((alpha))'],
  ['lll3da]', 'x[[alpha]]y'],
  ['l2di)', '(alpha)'],
  // On an outer delimiter only the outer pair encloses the cursor.
  ['$2di)', '((abc))'],
  ['2di)', '((abc))'],
  // Sibling pairs do not enclose the cursor.
  ['4l2di)', '((a)b(c))'],
  // The second opener takes the last closer, which leaves the first opener without a partner.
  ['lll2di)', '((abc) (d)'],
  ['5l2d3i)', '(((((a)))))'],
]) {
  test(`${keys} makes no edit in ${JSON.stringify(text)} when too few pairs enclose the cursor`, async () => {
    const { editor, edits } = await runKeys(text, keys);
    assert.deepEqual(edits, []);
    assert.equal(editor.lines.join('\n'), text);
    assert.equal(editor.register, undefined);
    assert.equal(editor.pendingVimKeys, undefined);
  });
}

for (const [scope, target, text, cursorCol, count, targetRange] of [
  ['inner', 'paren', '((alpha))', 3, 2, { start: 1, end: 8 }],
  ['around', 'paren', '((alpha))', 3, 2, { start: 0, end: 9 }],
  ['inner', 'bracket', 'x[[alpha]]y', 3, 2, { start: 2, end: 9 }],
  ['around', 'bracket', 'x[[alpha]]y', 3, 2, { start: 1, end: 10 }],
  ['inner', 'paren', '((abc))', 5, 2, { start: 1, end: 6 }],
  ['inner', 'paren', '((abc))', 1, 2, { start: 1, end: 6 }],
  ['inner', 'paren', '((abc))', 5, 1, { start: 2, end: 5 }],
  ['inner', 'paren', '((abc) (d)', 3, 1, { start: 2, end: 5 }],
]) {
  test(`count ${count} resolves the ${scope} ${target} object at column ${cursorCol} of ${JSON.stringify(text)}`, async () => {
    const resolved = await resolveObject(text, cursorCol, { scope, target, count });
    assert.equal('obstruction' in resolved, false);
    assert.deepEqual(resolved.targetRange, targetRange);
    assert.equal(resolved.count, count);
    assert.equal(resolved.targetShape, 'charwise');
  });
}

for (const [target, text, cursorCol, count] of [
  ['paren', '((alpha))', 3, 3],
  ['bracket', 'x[[alpha]]y', 3, 3],
  ['paren', '(alpha)', 1, 2],
  ['paren', 'alpha', 1, 2],
  ['paren', '((abc))', 6, 2],
  ['paren', '((abc))', 0, 2],
  ['paren', '((a)b(c))', 4, 2],
  ['paren', '((abc) (d)', 3, 2],
  ['brace', '{{a}}', 2, Number.MAX_SAFE_INTEGER],
]) {
  test(`count ${count} reports a missing ${target} delimiter at column ${cursorCol} of ${JSON.stringify(text)}`, async () => {
    for (const scope of ['inner', 'around']) {
      const resolved = await resolveObject(text, cursorCol, { scope, target, count });
      assert.equal(resolved.obstruction, 'missing-delimiter', scope);
      assert.equal('targetRange' in resolved, false, scope);
    }
  });
}

for (const [target, text] of [
  ['doubleQuote', '"a"'],
  ['singleQuote', "'a'"],
  ['backtick', '`a`'],
]) {
  test(`a counted ${target} object stays unsupported`, async () => {
    const resolved = await resolveObject(text, 1, { scope: 'inner', target, count: 2 });
    assert.equal(resolved.obstruction, 'unsupported-count');
  });
}
