import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { checkMessage, extract, parseFragment, renderEntry, renderRelease, insertRelease } from '../changelog_markdown.mts';

const heading = '## Changelog\n';
const release = '## [1] - 2026-12-20\n';
const initial = '## Unreleased\n';
const fixture = (name: string) => readFileSync(new URL('./fixtures/changelog/' + name + '.md', import.meta.url), 'utf8');

test('body sections ignore comments and fenced headings and classify omission reasons', () => {
  for (const name of ['missing','heading-in-fence']) assert.equal(extract(fixture(name)).kind, 'missing');
  for (const name of ['empty','none-without-reason']) assert.equal(extract(fixture(name)).kind, 'empty');
  for (const text of ['<!-- open', 'none: why\n- also', '~~~open', '### heading', '~~~~\n~~~', '~~~\n~~~info']) {
    assert.equal(extract(heading + text).kind, 'malformed');
  }
  assert.deepEqual(extract(heading + 'none: CI only,\nno shipped change.\n'), { kind:'none', text:'CI only,\nno shipped change.' });
  assert.equal(extract(heading + '~~~~\n## literal\n~~~\n~~~~~\n## End').text, '~~~~\n## literal\n~~~\n~~~~~');
});

test('body rendering preserves lists, prose, literal code and missing identities', () => {
  const bodies = [fixture('paragraphs'), fixture('none'), fixture('list'), null, fixture('empty'), fixture('missing')];
  const result = renderRelease('1','2026-12-20', bodies.map((body,i) => ({ number:i+7, body })));
  assert.deepEqual(result.missing, [10,11,12]);
  assert.equal(result.text, release + '\n- (#7) The reader accepts empty ropes.\n\n  An empty rope now reads back as zero\n  bytes instead of failing.\n'
    + '- (#9) Added `jim-cli verify`.\n- (#9) Removed the `--legacy` flag;\n  use `--strict` instead.\n  - nested detail\n');
  assert.equal(renderEntry(5,extract(fixture('fenced')).text).join('\n'),
    '- (#5) Added the `--trace` flag:\n\n  ```sh\n  # run it\n\n  jim-cli --trace\n  ```');
  assert.deepEqual(renderEntry(7,'~~~\ncode\n~~~'), ['- (#7)', '', '  ~~~', '  code', '  ~~~']);
  assert.deepEqual(renderEntry(3,'- a\n- b\n\nMore.'), ['- (#3) a','- (#3) b','','  More.']);
});

test('every accepted fence layout survives a second insertion', () => {
  const prefixes = ['- Item\n','Example\n\n','Example\n','- Item\n\n','','Example\n\n- Item\n\n','- Item\n\nExample\n\n','- Item\n\n  continuation\n\n'];
  let accepted = 0;
  for (const prefix of prefixes) for (const fence of ['~~~','```']) {
    for (let a=0;a<6;a++) for (let b=0;b<6;b++) for (let c=0;c<8;c++) {
      const raw = prefix + ' '.repeat(a) + fence + 'py\n' + ' '.repeat(c) + fence + '\nsample\n' + ' '.repeat(b) + fence;
      let section;
      try { section = parseFragment(raw); } catch (error) {
        assert.match(String(error), /unclosed code fence/);
        continue;
      }
      accepted++;
      const text = release + '\n' + renderEntry(1,section.text).join('\n') + '\n';
      const once = insertRelease(initial,text);
      assert.equal(insertRelease(once,text),once,raw);
    }
  }
  assert.equal(accepted,2304);
});

test('fold Unreleased, preserve scaffolds, reject conflicting dates and missing headings', () => {
  const text = release + '\n- (#9) New\n';
  for (const header of [initial,'## [Unreleased]\n']) {
    const tail = '\n- prior (#9)\n\n## [0]\n';
    const expected = header + '\n' + text + tail;
    assert.equal(insertRelease(header + tail,text),expected);
    assert.equal(insertRelease(header + '\n' + release + tail,text),expected);
    assert.equal(insertRelease(expected,text),expected);
    assert.equal(insertRelease(header.trim(),text),header + '\n' + text);
  }
  assert.throws(() => insertRelease('## [0]\n',text), /Unreleased/);
  assert.throws(() => insertRelease(initial + '## [1] - other\n',text), /--date/);
});

test('historical body checks distinguish missing, empty and invalid text', () => {
  for (const [body,reason] of [['','missing'],[heading,'empty'],[heading + '~~~','unclosed code fence']]) {
    assert.ok(checkMessage(extract(body))?.includes(reason));
  }
  assert.equal(checkMessage(extract(fixture('none'))),null);
  assert.equal(checkMessage(extract(fixture('list'))),null);
});

test('legacy separators apply to headings, lists, fences and mixed omissions', () => {
  for (const space of ['\u0085', '\u001c', '\u001d', '\u001e', '\u001f', '\u2003']) {
    assert.deepEqual(extract('##' + space + 'Changelog\nItem\n##' + space + 'End'), { kind:'entry', text:'Item' });
    assert.throws(() => parseFragment('###' + space + 'Title'), /heading/);
    assert.throws(() => parseFragment('none: why\n' + space + '-' + space + 'item'), /entries after/);
    assert.throws(() => parseFragment('Item\n' + space + 'none: why'), /mixed omission/);
    assert.equal(parseFragment('~~~\ncode\n~~~' + space).kind, 'entry');
    assert.deepEqual(renderEntry(9, '-' + space + 'Item'), ['-' + space + '(#9) Item']);
  }
});
