import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { importDist, REPO_ROOT } from './dist-helpers.mjs';

const SNAPSHOT_PATH = path.join(REPO_ROOT, 'spec', 'fixtures', 'vim-power-chord-syntax-snapshots.json');
const snapshots = JSON.parse(readFileSync(SNAPSHOT_PATH, 'utf8'));
// One key press each. None is a decimal digit key, though every one begins with a digit.
const MULTI_CHARACTER_DIGIT_KEYS = ['1x', '5a', '12', '1e3', '0x', '00'];
const LINE_OPERATORS = [
  ['c', 'change'],
  ['d', 'delete'],
  ['y', 'yank'],
  ['>', 'indent'],
  ['<', 'outdent'],
  ['=', 'format'],
  ['!', 'filter'],
];

test('Vim chord syntax parser matches complete, pending, and invalid snapshots', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const snapshot of snapshots) {
    assert.deepEqual(syntax.parseVimChordSyntax(snapshot.keys), snapshot.syntax, snapshot.name);
  }
});

test('Vim chord syntax parser accepts token streams behind the raw key boundary', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const snapshot of snapshots) {
    assert.deepEqual(syntax.parseVimChordTokens(snapshot.syntax.tokens), snapshot.syntax, snapshot.name);
  }
});

test('Vim chord syntax parser refuses a multi-character key that begins with a digit as an unknown key', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const key of MULTI_CHARACTER_DIGIT_KEYS) {
    for (const keys of [[key], [key, 'w'], [key, 'd', 'w'], [key, 'x']]) {
      const parsed = syntax.parseVimChordSyntax(keys);
      const chord = JSON.stringify(keys);
      assert.equal(parsed.kind, 'invalid', chord);
      assert.equal(parsed.family, 'unknown', chord);
      assert.equal(parsed.obstruction, 'unknownToken', chord);
      assert.equal(parsed.count, undefined, chord);
      assert.deepEqual(nonFiniteNumbers(parsed), [], chord);
    }
  }
});

test('Vim chord syntax parser keeps the digits already read when a multi-character key follows them', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const key of MULTI_CHARACTER_DIGIT_KEYS) {
    const afterCount = syntax.parseVimChordSyntax(['2', key, 'w']);
    assert.equal(afterCount.kind, 'invalid', key);
    assert.equal(afterCount.family, 'unknown', key);
    assert.equal(afterCount.obstruction, 'unknownToken', key);
    assert.equal(afterCount.count, 2, key);
    assert.deepEqual(nonFiniteNumbers(afterCount), [], key);

    const asTarget = syntax.parseVimChordSyntax(['d', key, 'w']);
    assert.equal(asTarget.kind, 'invalid', key);
    assert.equal(asTarget.operator, 'delete', key);
    assert.equal(asTarget.obstruction, 'unexpectedOperatorTarget', key);
    assert.equal(asTarget.count, undefined, key);
    assert.deepEqual(nonFiniteNumbers(asTarget), [], key);
  }
});

test('Vim chord syntax parser completes counts supplied as individual digit keys', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const [keys, count] of [
    [['1', '0', '4', 'w'], 104],
    [['1', '2', '0', 'd', 'd'], 120],
    [['d', '2', '0', 'w'], 20],
  ]) {
    const parsed = syntax.parseVimChordSyntax(keys);
    const chord = JSON.stringify(keys);
    assert.equal(parsed.kind, 'complete', chord);
    assert.equal(parsed.count, count, chord);
    assert.deepEqual(nonFiniteNumbers(parsed), [], chord);
  }
});

test('Vim chord syntax parser reads a leading zero as the line-start motion without a count', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const [keys, family] of [[['0'], 'motion'], [['d', '0'], 'operatorMotion']]) {
    const parsed = syntax.parseVimChordSyntax(keys);
    const chord = JSON.stringify(keys);
    assert.equal(parsed.kind, 'complete', chord);
    assert.equal(parsed.family, family, chord);
    assert.equal(parsed.motion, 'lineStart', chord);
    assert.equal(parsed.count, undefined, chord);
    assert.deepEqual(nonFiniteNumbers(parsed), [], chord);
  }
});

test('Vim chord syntax parser reads a repeated line operator as that operator over the current line', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const [key, operator] of LINE_OPERATORS) {
    for (const [keys, count, register] of [
      [[key, key], undefined, undefined],
      [['3', key, key], 3, undefined],
      [[key, '3', key], 3, undefined],
      [['2', key, '3', key], 6, undefined],
      [['"', 'a', '3', key, key], 3, 'a'],
    ]) {
      const parsed = syntax.parseVimChordSyntax(keys);
      const chord = JSON.stringify(keys);
      assert.equal(parsed.kind, 'complete', chord);
      assert.equal(parsed.family, 'operatorMotion', chord);
      assert.equal(parsed.operator, operator, chord);
      assert.equal(parsed.motion, 'lineCurrent', chord);
      assert.equal(parsed.count, count, chord);
      assert.equal(parsed.register, register, chord);
      assert.deepEqual(syntax.parseVimChordTokens(parsed.tokens), parsed, chord);
    }
  }
});

test('Vim chord syntax parser refuses a line operator followed by a different operator key', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  // = and gq both format, but only repeating the same key names the current line.
  for (const keys of [['=', 'g', 'q'], ['g', 'q', '='], ['>', '<'], ['<', '>'], ['!', '='], ['d', '>'], ['>', 'd']]) {
    const parsed = syntax.parseVimChordSyntax(keys);
    const chord = JSON.stringify(keys);
    assert.equal(parsed.kind, 'invalid', chord);
    assert.equal(parsed.obstruction, 'unexpectedOperatorTarget', chord);
    assert.equal(parsed.motion, undefined, chord);
  }
});

test('Vim chord syntax parser reads an initial i or a as a mode switch and refuses the keys after it', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  for (const [key, modeSwitch] of [['i', 'insertBefore'], ['a', 'insertAfter']]) {
    const alone = syntax.parseVimChordSyntax([key]);
    assert.equal(alone.kind, 'complete', key);
    assert.equal(alone.modeSwitch, modeSwitch, key);

    for (const prefix of ['', '3', '"a', '"a3']) {
      for (const literal of ['w', 'p', '"', '(', 'z']) {
        const chord = prefix + key + literal;
        const parsed = syntax.parseVimChordSyntax([...chord]);
        assert.equal(parsed.kind, 'invalid', chord);
        assert.equal(parsed.family, 'modeSwitch', chord);
        assert.equal(parsed.modeSwitch, modeSwitch, chord);
        assert.equal(parsed.textObject, undefined, chord);
        assert.equal(parsed.obstruction, 'trailingTokens', chord);
      }
    }
  }
});

test('Vim chord syntax parser keeps every operator and text object form with counts and registers', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');
  const operators = [...LINE_OPERATORS, ['gq', 'format'], ['gu', 'lowercase'], ['gU', 'uppercase'], ['g~', 'swapCase']];

  for (const [keys, operator] of operators) {
    for (const [scopeKey, scope] of [['i', 'inner'], ['a', 'around']]) {
      for (const [targetKey, target] of [['w', 'word'], ['p', 'paragraph'], ['"', 'doubleQuote'], ['>', 'angle']]) {
        for (const [before, after, count, register] of [
          ['', '', undefined, undefined],
          ['2', '', 2, undefined],
          ['', '3', 3, undefined],
          ['"a2', '3', 6, 'a'],
        ]) {
          const chord = before + keys + after + scopeKey + targetKey;
          const parsed = syntax.parseVimChordSyntax([...chord]);
          assert.equal(parsed.kind, 'complete', chord);
          assert.equal(parsed.family, 'operatorTextObject', chord);
          assert.equal(parsed.operator, operator, chord);
          assert.deepEqual(parsed.textObject, { scope, target }, chord);
          assert.equal(parsed.count, count, chord);
          assert.equal(parsed.register, register, chord);
        }
      }
    }
  }
});

test('Vim chord syntax parser refuses a token stream that opens with a text object', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');
  const token = { kind: 'textObject', raw: ['i', '"'], at: 0, scope: 'inner', target: 'doubleQuote' };

  const parsed = syntax.parseVimChordTokens([token]);
  assert.equal(parsed.kind, 'invalid');
  assert.equal(parsed.family, 'textObject');
  assert.equal(parsed.obstruction, 'strayTextObject');
});

function nonFiniteNumbers(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? [] : [value];
  }
  return value != null && typeof value === 'object' ? Object.values(value).flatMap(nonFiniteNumbers) : [];
}

test('Vim chord syntax constants are stable for agent witnesses', async () => {
  const syntax = await importDist('app', 'workspace', 'vim-chord-syntax.js');

  assert.equal(syntax.VimChordSyntaxKinds.Complete, 'complete');
  assert.equal(syntax.VimChordSyntaxKinds.Pending, 'pending');
  assert.equal(syntax.VimChordSyntaxKinds.Invalid, 'invalid');
  assert.equal(syntax.VimChordSyntaxFamilies.OperatorTextObject, 'operatorTextObject');
  assert.equal(syntax.VimChordSyntaxFamilies.CommandLine, 'commandLine');
  assert.equal(syntax.VimChordSyntaxFamilies.Put, 'put');
  assert.equal(syntax.VimChordObstructions.UnknownToken, 'unknownToken');
  assert.equal(syntax.VimChordObstructions.TrailingTokens, 'trailingTokens');
});
