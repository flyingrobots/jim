import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test, { type TestContext } from 'node:test';
import { fixture, initial } from './changelog_fixture.ts';

function archive(t: TestContext) {
  const f = fixture(t);
  const record = '.changelog/legacy/' + f.old + '.json';
  const approval = '.changelog/approvals/' + f.old + '.json';
  const text = 'Synthetic evidence only. Déjà vu.\n';
  const bindings = {
    commit: f.old, pr: 645, sha256: createHash('sha256').update(text).digest('hex'),
    provenance: 'corroborated_recovery', sources: ['fixture:event'], approval: 'fixture:review',
  };
  function pair(change = {}) {
    const fields = { ...bindings, ...change };
    return { [record]: JSON.stringify({ ...fields, text }), [approval]: JSON.stringify(fields) };
  }
  function refuse(files: Record<string, string | Buffer | null>, modes = {}) {
    const source = f.commit(f.pin, files, modes);
    f.release(1, f.base, f.pin, '--archive', source, '--write');
    assert.equal(f.read(), initial);
  }
  return { ...f, record, approval, text, pair, refuse };
}

test('only a complete pinned archive can bridge the cutover', t => {
  const {base, old, pin, commit, release, git, record, approval, text, pair, refuse} = archive(t);
  release(1, base, pin);
  for (const provenance of ['original_event', 'corroborated_recovery']) {
    const files = pair({ provenance });
    const source = commit(pin, files);
    const result = release(0, base, pin, '--archive', source);
    const tag = provenance === 'original_event' ? '' : ' **Reconstructed**';
    assert.equal(result.stdout, '## [1] - 2026-12-20\n\n- (#645)' + tag + ' ' + text + '- (#771) A new start.\n');
    const row = JSON.parse(result.stderr).coverage[0];
    assert.equal(row.blob, git(['rev-parse', source + ':' + record]));
    assert.equal(row.provenance, provenance);
    assert.equal(row.approval, 'fixture:review');
    release(0, base, old, '--archive', source);
    refuse({ ...files, [approval]: null });
    refuse({ ...files, [record]: null });
  }
  refuse(pair({ pr: 771 }));
});

test('agreement and validity are independent for every binding', t => {
  const {pair, refuse, approval, record} = archive(t);
  for (const change of [{commit:'1'.repeat(40)}, {pr:624}, {sha256:'a'.repeat(64)}, {sources:['other']},
    {approval:'other'}, {provenance:'original_event'}, {extra:'unsigned'}]) {
    refuse({ ...pair(), [approval]: pair(change)[approval] });
  }
  for (const change of [{commit:'1'.repeat(40)}, {pr:true}, {pr:0}, {sources:[]}, {sources:[' ']},
    {sources:['x','x']}, {approval:''}, {sha256:'a'.repeat(64)}, {provenance:'unestablished'}, {extra:'unsigned'}]) {
    refuse(pair(change));
  }
  refuse({ ...pair(), [record]: pair()[record].replace('\\n', '') });
});

test('ambiguous paths, irregular modes, duplicate fields and noninteger tokens fail closed', t => {
  const {pair, refuse} = archive(t);
  for (const [path,data] of Object.entries(pair())) {
    for (const value of ['{"pr":645,' + data.slice(1), '[]', Buffer.from([255]), '{"pr":NaN}', data.replace('645','645.0')]) {
      refuse({ ...pair(), [path]: value });
    }
    refuse({ ...pair(), [path.replace('.json','.JSON')]: data });
    for (const mode of ['120000','100755']) refuse(pair(), { [path]: mode });
  }
});

test('a partial archive cannot stand in for a second integration', t => {
  const {base,old,pin,commit,run,pair} = archive(t);
  const second = commit(old,{feature:'second'});
  const cutover = commit(second,{'.changelog/format-v1':'1\n','.changelog/fragments/771.md':'Start.'});
  const partial = commit(pin,pair());
  const approval = '.changelog/approvals/' + second + '.json';
  const files = Object.fromEntries(Object.entries(pair({commit:second,pr:624})).map(([path,data]) => [path.replace(old,second),data]));
  const inconsistent = commit(partial,{...files,[approval]:files[approval].replace('624','625')});
  const complete = commit(partial,files);
  for (const to of [second,cutover]) {
    const args = ['release',base,to,'1','--date','2026-12-20','--cutover',cutover,'--archive'];
    run(1,...args,partial);
    run(1,...args,inconsistent);
    const result = run(0,...args,complete);
    const numbers = JSON.parse(result.stderr).coverage.map((row:{pr:number}) => row.pr);
    assert.deepEqual(numbers,to === second ? [645,624] : [645,624,771]);
  }
});
