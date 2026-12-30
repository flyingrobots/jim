import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { importDist, REPO_ROOT } from './dist-helpers.mjs';

const SNAPSHOT_PATH = path.join(REPO_ROOT, 'spec', 'fixtures', 'vim-power-grammar-snapshots.json');
const snapshots = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
// One key press each. None is a decimal digit key, though every one begins with a digit.
const MULTI_CHARACTER_DIGIT_KEYS = ['1x', '5a', '12', '1e3', '0x', '00'];

test('Vim grammar tokenizer matches syntax snapshots', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');

  for (const snapshot of snapshots) {
    assert.deepEqual(grammar.tokenizeVimKeys(snapshot.keys), snapshot.tokens, snapshot.name);
  }
});

test('Vim grammar tokenizer builds a count from individual decimal digit keys', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');

  assert.deepEqual(grammar.tokenizeVimKeys(['1', '0', '4', 'd', 'w']), [
    { kind: 'count', raw: ['1', '0', '4'], at: 0, value: 104 },
    { kind: 'operator', raw: ['d'], at: 3, operator: 'delete' },
    { kind: 'motion', raw: ['w'], at: 4, motion: 'wordForward' },
  ]);
  assert.deepEqual(grammar.tokenizeVimKeys(['d', '2', '0', 'w']), [
    { kind: 'operator', raw: ['d'], at: 0, operator: 'delete' },
    { kind: 'count', raw: ['2', '0'], at: 1, value: 20 },
    { kind: 'motion', raw: ['w'], at: 3, motion: 'wordForward' },
  ]);
});

test('Vim grammar tokenizer reads a repeated line operator key as the operator and the current line', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');

  for (const [key, operator] of [
    ['c', 'change'],
    ['d', 'delete'],
    ['y', 'yank'],
    ['>', 'indent'],
    ['<', 'outdent'],
    ['=', 'format'],
    ['!', 'filter'],
  ]) {
    assert.deepEqual(grammar.tokenizeVimKeys(['3', key, key]), [
      { kind: 'count', raw: ['3'], at: 0, value: 3 },
      { kind: 'operator', raw: [key], at: 1, operator },
      { kind: 'motion', raw: [key], at: 2, motion: 'lineCurrent' },
    ], key);
  }
});

test('Vim grammar tokenizer reads i and a as mode switches unless a text object can follow', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');
  const kinds = (keys) => grammar.tokenizeVimKeys([...keys]).map((token) => token.kind);

  assert.deepEqual(grammar.tokenizeVimKeys(['i', 'w']), [
    { kind: 'modeSwitch', raw: ['i'], at: 0, modeSwitch: 'insertBefore' },
    { kind: 'motion', raw: ['w'], at: 1, motion: 'wordForward' },
  ]);
  assert.deepEqual(grammar.tokenizeVimKeys(['a', 'p']), [
    { kind: 'modeSwitch', raw: ['a'], at: 0, modeSwitch: 'insertAfter' },
    { kind: 'operator', raw: ['p'], at: 1, operator: 'putAfter' },
  ]);
  for (const [keys, expected] of [
    ['i', ['modeSwitch']],
    ['a', ['modeSwitch']],
    ['3iw', ['count', 'modeSwitch', 'motion']],
    ['"aiw', ['register', 'modeSwitch', 'motion']],
    // These chords are already complete, so nothing is waiting for a text object.
    ['xiw', ['operator', 'modeSwitch', 'motion']],
    ['ddiw', ['operator', 'motion', 'modeSwitch', 'motion']],
    ['dwiw', ['operator', 'motion', 'modeSwitch', 'motion']],
    ['diwiw', ['operator', 'textObject', 'modeSwitch', 'motion']],
  ]) {
    assert.deepEqual(kinds(keys), expected, keys);
  }
});

test('Vim grammar tokenizer keeps text objects after an operator or in a visual selection', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');
  const kinds = (keys) => grammar.tokenizeVimKeys([...keys]).map((token) => token.kind);

  for (const [keys, expected] of [
    ['diw', ['operator', 'textObject']],
    ['d2iw', ['operator', 'count', 'textObject']],
    ['"a2d3ap', ['register', 'count', 'operator', 'count', 'textObject']],
    ['gUiw', ['operator', 'textObject']],
    ['>ip', ['operator', 'textObject']],
    ['viw', ['visualPrefix', 'textObject']],
    ['Vap', ['visualPrefix', 'textObject']],
    ['v2iw', ['visualPrefix', 'count', 'textObject']],
    ['vwiwaw', ['visualPrefix', 'motion', 'textObject', 'textObject']],
  ]) {
    assert.deepEqual(kinds(keys), expected, keys);
  }
  assert.deepEqual(kinds(['ctrl-v', 'i', 'w']), ['visualPrefix', 'textObject']);
});

test('Vim grammar tokenizer reads a leading zero as the line-start motion, not a count', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');

  assert.deepEqual(grammar.tokenizeVimKeys(['0']), [
    { kind: 'motion', raw: ['0'], at: 0, motion: 'lineStart' },
  ]);
  assert.deepEqual(grammar.tokenizeVimKeys(['d', '0']), [
    { kind: 'operator', raw: ['d'], at: 0, operator: 'delete' },
    { kind: 'motion', raw: ['0'], at: 1, motion: 'lineStart' },
  ]);
  assert.deepEqual(grammar.tokenizeVimKeys(['0', '2', 'w']), [
    { kind: 'motion', raw: ['0'], at: 0, motion: 'lineStart' },
    { kind: 'count', raw: ['2'], at: 1, value: 2 },
    { kind: 'motion', raw: ['w'], at: 2, motion: 'wordForward' },
  ]);
});

test('Vim grammar tokenizer reads a multi-character key that begins with a digit as unknown', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');

  for (const key of MULTI_CHARACTER_DIGIT_KEYS) {
    assert.deepEqual(grammar.tokenizeVimKeys([key, 'w']), [
      { kind: 'unknown', raw: [key], at: 0 },
      { kind: 'motion', raw: ['w'], at: 1, motion: 'wordForward' },
    ], `${key} at the start of a chord`);
    assert.deepEqual(grammar.tokenizeVimKeys(['2', key, 'w']), [
      { kind: 'count', raw: ['2'], at: 0, value: 2 },
      { kind: 'unknown', raw: [key], at: 1 },
      { kind: 'motion', raw: ['w'], at: 2, motion: 'wordForward' },
    ], `${key} after a count digit`);
  }
});

test('Vim grammar token kind constants are stable for agent witnesses', async () => {
  const grammar = await importDist('app', 'workspace', 'vim-grammar.js');

  assert.deepEqual(grammar.VimGrammarTokenKinds, {
    CommandLineInvocation: 'commandLineInvocation',
    CommandLineText: 'commandLineText',
    Count: 'count',
    MacroControl: 'macroControl',
    Mark: 'mark',
    ModeSwitch: 'modeSwitch',
    Motion: 'motion',
    Operator: 'operator',
    Prefix: 'prefix',
    Register: 'register',
    TextObject: 'textObject',
    Unknown: 'unknown',
    VisualPrefix: 'visualPrefix',
  });
});
