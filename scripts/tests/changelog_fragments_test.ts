import assert from 'node:assert/strict';
import test from 'node:test';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fixture, note, first, marker, initial, log } from './changelog_fixture.ts';

test('cutover and release branch authorization use exact objects', t => {
  const { old, pin, commit, check, release, cwd, read } = fixture(t);
  check(1, old, pin, '771');
  check(0, old, pin, '771', '--bootstrap');
  check(1, pin, commit(pin, {}), '9');
  const end = commit(pin, { [note]: 'none: Fixture only', [log]: 'changed' });
  check(1, pin, end, '9');
  check(0, pin, end, '9', '--same-repo');
  check(1, pin, end, '8', '--same-repo');
  check(1, pin, end, '9', '--same-repo', '--bootstrap');
  const result = release(0, old, end);
  assert.equal(result.stdout, '## [1] - 2026-12-20\n\n- (#771) A new start.\n');
  assert.deepEqual(JSON.parse(result.stderr).coverage.map((row: {pr:number}) => row.pr), [771, 9]);
  assert.equal(release(0, old, end).stderr, result.stderr);
  assert.equal(release(0, pin, end).stdout, '## [1] - 2026-12-20\n');
  release(1, old, end, '--cutover', end);
  release(1, old, 'f'.repeat(40));
  release(1, pin, commit(pin, {}), '--write');
  release(2, old, end, '--allow-missing');
  assert.equal(read(), initial);
  writeFileSync(join(cwd, '.git/shallow'), old + '\n');
  release(1, old, end);
});

test('only one canonical, regular, valid fragment may be added', t => {
  const { pin, commit, check } = fixture(t);
  for (const text of [' ', '<!-- hidden -->', 'none: ', 'none: no\n- Also', '## Heading', 'none: no\nnone: twice',
    'bad\0text', 'none: x\n\nmore', 'entry\nnone: x', '\ufefftext', 'x\ry', Buffer.from([255]), 'x'.repeat(65537)]) {
    check(1, pin, commit(pin, { [note]: text }), '9');
  }
  for (const mode of ['120000', '100755']) check(1, pin, commit(pin, { [note]: '771.md' }, { [note]: mode }), '9');
  for (const path of ['09.md','10.md','11.MD']) {
    check(1, pin, commit(pin, { [note]: 'valid', ['.changelog/fragments/' + path]: 'extra' }), '9');
  }
  check(1, pin, commit(pin, { '.changelog/fragments/09.md': 'bad' }), '9');
  check(1, pin, commit(pin, { [note]: 'A new start.', [first]: null }), '9');
  check(1, pin, commit(pin, { [note]: 'ok', '.CHANGELOG/fragments/2.md': 'alias' }), '9');
});

test('restoring a deleted, renamed or edited record cannot repair history', t => {
  const { pin, commit, release, read } = fixture(t);
  const renamed = '.changelog/fragments/99.md';
  const edits: Record<string,string|null>[] = [{ [first]: null }, { [first]: null, [renamed]: 'A new start.' }, { [first]: 'Edit' }, { [marker]: null }];
  for (const change of edits) {
    const bad = commit(pin, { [note]: 'new', ...change });
    const end = commit(bad, { [first]: 'A new start.', [marker]: '1\n', [renamed]: null, '.changelog/fragments/8.md': 'Other' });
    release(1, pin, end, '--write');
    release(1, bad, end);
    assert.equal(read(), initial);
  }
});

test('only integrations count, including reverts and equal prose in either order', t => {
  const { pin, commit, release } = fixture(t);
  const topic = commit(pin, { feature: 'enabled' });
  for (const [a,b] of [[4,7],[7,4]]) {
    const changes = { ['.changelog/fragments/' + a + '.md']: 'Same.', feature: 'enabled' };
    const merge = commit(pin, changes, {}, [commit(topic, changes)]);
    const end = commit(merge, { ['.changelog/fragments/' + b + '.md']: 'Same.', feature: 'disabled' });
    release(1, topic, end);
    assert.equal(release(0, pin, end).stdout, '## [1] - 2026-12-20\n\n- (#' + a + ') Same.\n- (#' + b + ') Same.\n');
  }
});

test('nested and literal fences survive repeated writes without moving prior releases', t => {
  const { pin, commit, check, release, read, write } = fixture(t);
  const prior = '## [0]\n\nPrevious\n';
  for (const text of ['- Item\n\n    ~~~py\n    print(1)\n    ~~~', '~~~\n    ~~~\n## literal\n~~~',
    'Example\n\n~~~\n  left\n    right\n~~~', '~~~\n- literal\n~~~', '- Item\n     ~~~\n## literal\n     ~~~']) {
    write(initial + '\n' + prior);
    const end = commit(pin, { [note]: text });
    check(0, pin, end, '9');
    release(0, pin, end, '--write');
    const once = read();
    assert.ok(once.endsWith(prior));
    assert.equal(once.split('(#9)').length, 2);
    if (text.includes('print')) assert.ok(once.includes('\n    ~~~py\n    print'));
    if (text.includes('left')) assert.ok(once.includes('\n    left\n      right'));
    release(0, pin, end, '--write');
    assert.equal(read(), once);
  }
});

test('a wrong marker, missing marker or repinned history cannot establish the cutover', t => {
  const {old,pin,commit,release,check} = fixture(t);
  const wrong = commit(old,{[marker]:'2\n',[first]:'new'});
  check(1,old,wrong,'771','--bootstrap');
  release(1,old,wrong,'--cutover',wrong);
  release(1,old,pin,'--cutover',old);
  release(1,pin,commit(pin,{[marker]:'2\n',[note]:'new'}));
});

test('release dates and fragment identities survive normalization without rounding', t => {
  const {old,pin,commit,release,check} = fixture(t);
  const id = '9007199254740993';
  const end = commit(pin,{['.changelog/fragments/' + id + '.md']:'Exact.'});
  assert.ok(check(0,pin,end,id).stdout.includes('"pr": ' + id));
  const result = release(0,old,end,'--date','2026-W51-7');
  assert.ok(result.stdout.startsWith('## [1] - 2026-12-20\n'));
  assert.ok(result.stdout.includes('(#' + id + ') Exact.'));
  assert.ok(result.stderr.includes('"pr": ' + id));
  release(1,old,end,'--date','2026-02-29');
});

for (const boundary of ['\u0085', '\u001c', '\u001d', '\u001e', '\u001f']) {
  for (const prefix of ['', 'none: ']) {
    test('reject blank record ' + JSON.stringify(prefix) + ' with code point ' + boundary.codePointAt(0), t => {
      const { pin, commit, check, release } = fixture(t);
      const end = commit(pin, { [note]: prefix + boundary });
      release(1, pin, end);
      check(1, pin, end, '9');
    });
  }
}

test('nonblank records retain interior separators and trim trailing whitespace', t => {
  const { pin, commit, check, release } = fixture(t);
  const text = 'One\u0085two';
  const entry = commit(pin, { [note]: text + '\u001f' });
  const omission = commit(pin, { [note]: '\u001cnone:\u0085why\u001d' });
  check(0, pin, entry, '9');
  check(0, pin, omission, '9');
  assert.equal(release(0, pin, entry).stdout, '## [1] - 2026-12-20\n\n- (#9) ' + text + '\n');
  assert.equal(release(0, pin, omission).stdout, '## [1] - 2026-12-20\n');
});
