import assert from 'node:assert/strict';
import test from 'node:test';
import { mockJeditTheme, surfaceText } from './workspace-helpers.mjs';
import { importDist } from './dist-helpers.mjs';

const { historyView, renderHistoryView } = await importDist('ui', 'history-view.js');

function event(id, label, action, basis) {
  return { receipt: 'receipt-' + id, label, action, state: { id: 'basis-' + basis, label: 'S0' + basis } };
}

function fixture() {
  const scope = { bufferId: 'doc', worldlineId: 'branch', liveHeadId: 'basis-4' };
  const rows = [
    event(4, 'E4', 'Append', 4),
    { ...event(3, 'E3', 'Undo', 3), inverseOf: 'receipt-2' },
    event(2, 'E2', 'Append', 2),
    event(1, 'E1', 'Insert', 1),
  ];
  const selection = { ...scope, receipt: 'receipt-2' };
  return {
    live: { ...scope, label: 'S04', text: 'hello James' },
    selection, requestId: 7,
    preview: { ...selection, requestId: 7, basisHeadId: 'basis-2', kind: 'ready', text: 'hello world' },
    page: {
      ...scope, rows, exhausted: true,
      evidence: [{ complete: true, verified: true, gap: false }],
      undo: { kind: 'target', receipt: 'receipt-4' }, redo: { kind: 'confirmed-absent' },
    },
  };
}

function frame(input, width = 100, height = 24) {
  return surfaceText(renderHistoryView(historyView(input), mockJeditTheme(), width, height));
}

for (const [width, height] of [[100, 24], [48, 18], [24, 12]]) {
  test('greeting at ' + width + 'x' + height + ' contrasts the current words with the result independently of the append', () => {
    const input = fixture();
    const saved = structuredClone(input);
    const output = frame(input, width, height);
    const lines = output.split('\n');
    assert.equal(lines.length, height);
    assert.deepEqual([...new Set(lines.map(line => line.length))], [width]);
    assert.match(output, /Preview S02[\s\S]*hello world[\s\S]*-  James[\s\S]*\+  world/);
    assert.match(output, /Live S04[\s\S]*Undo E4[\s\S]*Redo absent[\s\S]*> E2 S02 Append[\s\S]*Inspecting E2[\s\S]*Reversed by E3/);
    assert.match(lines.at(-1), /Esc close/);
    assert.doesNotMatch(output, /Enter|Restore/);
    assert.deepEqual(input, saved);
  });

  test('long details leave summary, list and inspection geometry fixed at width ' + width, () => {
    const input = fixture();
    const original = frame(input, width, height).split('\n');
    input.page.rows[2].detail = 'An explanation '.repeat(90);
    const longer = frame(input, width, height).split('\n');
    assert.match(historyView(input).details.join(' '), /An explanation/);
    assert.deepEqual(longer.slice(0, -2), original.slice(0, -2));
    assert.equal(longer.at(-1), original.at(-1));
  });
}

test('reordered rows with changed local labels keep selection by receipt and scroll the selected row into view', () => {
  const input = fixture();
  input.page.rows[2].label = 'E9';
  input.page.rows.reverse();
  assert.match(frame(input, 24, 12), /> E9 S02 Append[\s\S]*Inspecting E9/);
});

test('lost identity clears preview and details even when the label and state remain', () => {
  const input = fixture();
  input.page.rows[2].receipt = 'other';
  assert.match(frame(input), /Selection lost/);
  assert.deepEqual(historyView(input).details, []);
  assert.doesNotMatch(frame(input), /hello world|Inspecting E2|> E2/);
});

test('a mixed tick shares a state without awarding a row a live badge', () => {
  const input = fixture();
  input.page.rows.unshift(event(6, 'E6', 'Edit', 4), event(5, 'E5', 'Declined', 4));
  const output = frame(input);
  assert.match(output, /E6 S04 Edit[\s\S]*E5 S04 Declined[\s\S]*E4 S04 Append/);
  assert.equal(output.match(/Live/g)?.length, 1);
  assert.equal(historyView(input).selected.receipt, 'receipt-2');
});

test('a visible adjacent Undo without inverse evidence proves no link', () => {
  const input = fixture();
  delete input.page.rows[1].inverseOf;
  assert.match(frame(input), /E3 S03 Undo/);
  assert.doesNotMatch(frame(input), /Reversed by|Reverses/);
});

test('an explicit inverse link identifies the reversed submission', () => {
  const input = fixture();
  input.selection.receipt = 'receipt-3';
  assert.match(frame(input), /Reverses E2/);
});

test('live basis and target outside the loaded window retain their independent references', () => {
  const input = fixture();
  input.page.rows.shift();
  input.page.undo.label = 'E4';
  assert.match(frame(input), /Live S04 outside[\s\S]*Undo E4 outside/);
});

for (const [direction, other] of [['undo', 'Redo absent'], ['redo', 'Undo E4']]) {
  for (const [answer, expected] of [
    [{ kind: 'target', receipt: 'receipt-2' }, 'E2'],
    [{ kind: 'obstructed', reason: 'read only' }, 'blocked read only'],
    [{ kind: 'confirmed-absent' }, 'absent'],
    [{ kind: 'unknown' }, 'unknown'],
  ]) {
    test(direction + ' independently reports ' + expected, () => {
      const input = fixture();
      input.page[direction] = answer;
      const output = frame(input);
      assert.ok(output.includes((direction === 'undo' ? 'Undo ' : 'Redo ') + expected), output);
      assert.ok(output.includes(other), output);
    });
  }
}

for (const [key, value] of [
  ['bufferId', 'other'], ['worldlineId', 'other'], ['liveHeadId', 'other'],
  ['basisHeadId', 'other'], ['receipt', 'other'], ['requestId', 6],
]) {
  test('stale preview with mismatched ' + key + ' clears the prior result', () => {
    const input = fixture();
    input.preview[key] = value;
    assert.match(frame(input), /Preview stale/);
    assert.doesNotMatch(frame(input), /hello world|Enter|Restore/);
  });
}

for (const kind of ['pending', 'unavailable']) {
  test(kind + ' preview preserves selection without leaking old text or actions', () => {
    const input = fixture();
    input.preview.kind = kind;
    const output = frame(input);
    assert.ok(output.includes('Preview ' + kind), output);
    assert.match(output, /Inspecting E2/);
    assert.doesNotMatch(output, /hello world|Enter|Restore/);
  });
}

test('equal text preserves distinct states and offers no replacement', () => {
  const input = fixture();
  input.preview.text = input.live.text;
  assert.match(frame(input), /Preview S02[\s\S]*Live S04[\s\S]*Identical text/);
  assert.doesNotMatch(frame(input), /Enter|Restore/);
});

test('stale page suppresses rows, preview and both reversal targets', () => {
  const input = fixture();
  input.page.liveHeadId = 'earlier';
  assert.match(frame(input), /Undo unknown[\s\S]*Redo unknown[\s\S]*History stale/);
  assert.doesNotMatch(frame(input), /E4|E2|hello world|absent/);
});

for (const [prior, exhausted, message] of [
  [{ complete: true, verified: true, gap: false }, true, 'No retained edits'],
  [{ complete: true, verified: true, gap: false }, false, 'No edits on this page'],
  [{ complete: false, verified: true, gap: false }, true, 'No edits on this page'],
  [{ complete: true, verified: false, gap: false }, true, 'Binding unverified'],
  [{ complete: true, verified: true, gap: true }, true, 'Earlier history missing'],
]) {
  test('empty history preserves earlier evidence for ' + JSON.stringify(prior) + ' exhausted=' + exhausted, () => {
    const input = fixture();
    input.page.rows = [];
    input.page.evidence.unshift(prior);
    input.page.exhausted = exhausted;
    const output = frame(input);
    assert.ok(output.includes(message), output);
    assert.match(output, /Retained edits only/);
    assert.equal(output.includes('No retained edits'), message === 'No retained edits');
  });
}

test('an unclassified submission remains visible without inventing a resulting state', () => {
  const input = fixture();
  delete input.page.rows[2].state;
  delete input.page.rows[2].action;
  assert.match(frame(input), /Preview unavailable[\s\S]*Unclassified submission/);
  assert.doesNotMatch(frame(input), /hello world/);
});

test('a gap remains visible on the smallest frame even with no rows', () => {
  const input = fixture();
  input.page.rows = [];
  input.page.evidence.unshift({ gap: true, verified: false, complete: false });
  assert.match(frame(input, 24, 12), /Earlier history missing/);
  assert.deepEqual(historyView(input).coverage, [
    'Earlier history missing', 'Binding unverified', 'Partial coverage', 'No edits on this page', 'Retained edits only',
  ]);
});

test('an off-page live state with the same local label cannot claim membership', () => {
  const input = fixture();
  input.page.rows[0].state.id = 'unrelated';
  assert.match(frame(input), /Live S04 outside/);
});

test('a complete final page cannot establish binding when earlier evidence is missing', () => {
  const input = fixture();
  input.page.rows = [];
  input.page.evidence = [];
  assert.match(frame(input), /Binding unverified/);
  assert.doesNotMatch(frame(input), /No retained edits/);
});

test('a smaller viewport preserves summary and exit with a space constraint', () => {
  const input = fixture();
  assert.match(frame(input, 24, 6), /Live S04[\s\S]*Undo E4[\s\S]*Redo absent[\s\S]*Too small[\s\S]*Inspecting E2[\s\S]*Esc close/);
});

test('the comparison keeps combined emoji intact and ignores unchanged suffixes', () => {
  const input = fixture();
  input.live.text = 'A👩‍💻B';
  input.preview.text = 'A👩‍🎨B';
  assert.deepEqual(historyView(input).preview.slice(2), ['- 👩‍💻', '+ 👩‍🎨']);
});

test('the fixed detail line scrolls without moving the selected row or splitting an emoji', () => {
  const input = fixture();
  input.page.rows[2].detail = 'Read more 👩‍🎨 here';
  const original = frame(input, 24, 12).split('\n');
  input.detailOffset = [...'Reversed by E3 · Read more '].length;
  const moved = frame(input, 24, 12).split('\n');
  assert.deepEqual(moved.slice(0, -2), original.slice(0, -2));
  assert.match(moved.at(-2), /^👩‍🎨/);
});

test('refresh at a new live basis keeps the selected receipt but discards the old comparison', () => {
  const input = fixture();
  input.live.liveHeadId = 'basis-5';
  input.live.label = 'S05';
  input.page.liveHeadId = 'basis-5';
  const output = frame(input);
  assert.match(output, /Preview stale[\s\S]*Live S05 outside[\s\S]*Inspecting E2/);
  assert.doesNotMatch(output, /hello world/);
});

for (const field of ['bufferId', 'worldlineId']) {
  test('selection from a different ' + field + ' cannot choose a matching receipt', () => {
    const input = fixture();
    input.selection[field] = 'different';
    assert.match(frame(input), /Selection lost/);
    assert.doesNotMatch(frame(input), /Inspecting E2|hello world/);
  });
}

test('a proven off-page inverse survives without changing either reversal target', () => {
  const input = fixture();
  input.selection.receipt = 'receipt-3';
  input.page.rows = input.page.rows.filter(row => row.receipt !== 'receipt-2');
  const output = frame(input, 24, 12);
  assert.match(output, /Inspecting E3[\s\S]*Reverses outside/);
  assert.deepEqual(historyView(input).details, ['Reverses outside receipt-2']);
  assert.match(output, /Undo E4[\s\S]*Redo absent/);
});

for (const field of ['bufferId', 'worldlineId', 'liveHeadId']) {
  test('stale ' + field + ' leaves selection unverified until an applicable refresh', () => {
    const input = fixture();
    const valid = input.page[field];
    input.page[field] = 'other';
    const stale = frame(input, 24, 12);
    assert.match(stale, /History stale[\s\S]*Selection unverified/);
    assert.doesNotMatch(stale, /Selection lost|Inspecting E2|Reversed by E3|hello world/);
    input.page[field] = valid;
    assert.match(frame(input, 24, 12), /Inspecting E2/);
    input.page.rows = [];
    assert.match(frame(input, 24, 12), /Selection lost/);
  });
}

for (const [shape, undo, redo] of [
  ['short', 'receipt-4', 'receipt-3'],
  ['shared prefix', 'a'.repeat(351) + '4', 'a'.repeat(351) + '3'],
]) {
  test('unlabelled off-page targets follow receipt identity when swapped, ' + shape, () => {
    const input = fixture();
    input.page.rows = input.page.rows.slice(2);
    input.page.exhausted = false;
    input.page.undo = { kind: 'target', receipt: undo };
    input.page.redo = { kind: 'target', receipt: redo };
    const original = frame(input, 24, 12).split('\n');
    const summary = historyView(input).summary;
    assert.ok(summary[1].includes(undo), summary[1]);
    assert.ok(summary[2].includes(redo), summary[2]);
    const first = original[5].slice(5).trimEnd();
    const second = original[6].slice(5).trimEnd();
    assert.notEqual(first, second);
    assert.match(first, /outside/);
    assert.match(second, /outside/);
    [input.page.undo, input.page.redo] = [input.page.redo, input.page.undo];
    const swapped = frame(input, 24, 12).split('\n');
    assert.equal(swapped[5].trimEnd(), 'Undo ' + second);
    assert.equal(swapped[6].trimEnd(), 'Redo ' + first);
  });
}

for (const [before, after, removed, added] of [
  ['\n', '\t', '\\n', '\\t'],
  ['\r', '\n', '\\r', '\\n'],
  ['\x1b', '\\', '\\u001b', '\\\\'],
  ['\t', '\\t', '\\t', '\\\\t'],
  ['\u0085', '\0', '\\u0085', '\\u0000'],
  ['\u2028', '\u2029', '\\u2028', '\\u2029'],
]) {
  test('compact comparison distinguishes ' + removed + ' from ' + added, () => {
    const input = fixture();
    input.live.text = 'a' + before + 'b';
    input.preview.text = 'a' + after + 'b';
    const lines = frame(input, 24, 12).split('\n');
    assert.equal(lines[1].trimEnd(), 'a' + added + 'b');
    assert.equal(lines[2].trimEnd(), '- ' + removed);
    assert.equal(lines[3].trimEnd(), '+ ' + added);
  });
}

for (const [live, preview, minus, plus, result] of [
  ['a', 'a ', '-', '+ \\s', 'a\\s'],
  ['a  ', 'a ', '- \\s\\s', '+ \\s', 'a\\s'],
  [' ', '', '- \\s', '+', ''],
  ['a ', 'a\\s', '- \\s', '+ \\\\s', 'a\\\\s'],
  ['a\u00a0', 'a ', '- \\u00a0', '+ \\s', 'a\\s'],
]) {
  test('visible trailing space comparison ' + JSON.stringify([live, preview]), () => {
    const input = fixture();
    input.live.text = live;
    input.preview.text = preview;
    const lines = frame(input, 24, 12).split('\n');
    assert.equal(lines[1].trimEnd(), result);
    assert.equal(lines[2].trimEnd(), minus);
    assert.equal(lines[3].trimEnd(), plus);
  });
}

for (const [width, height] of [[100, 24], [48, 18], [24, 12]]) {
  test('continuation stays visible independently of coverage at width ' + width, () => {
    const input = fixture();
    const exhausted = frame(input, width, height);
    assert.doesNotMatch(exhausted, /More pages/);
    input.page.exhausted = false;
    assert.ok(historyView(input).coverage.includes('More pages'));
    const continuing = frame(input, width, height);
    assert.match(continuing, /More pages/);
    assert.match(continuing, /Retained edits only/);
    assert.match(continuing, /> E2 S02 Append/);
    input.page.evidence[0].gap = true;
    const gap = frame(input, width, height);
    assert.match(gap, /Earlier history missing/);
    assert.match(gap, /More pages/);
    input.page.liveHeadId = 'stale';
    assert.doesNotMatch(frame(input, width, height), /More pages/);
  });
}

test('long space runs remain distinguishable when the frame would clip repeated escapes', () => {
  const input = fixture();
  input.live.text = ' '.repeat(50);
  input.preview.text = ' '.repeat(51);
  const lines = frame(input, 24, 12).split('\n');
  assert.equal(lines[1].trimEnd(), '\\s{51}');
  assert.equal(lines[2].trimEnd(), '- \\s');
  assert.equal(lines[3].trimEnd(), '+ \\s\\s');
});
