import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist } from './dist-helpers.mjs';

const { jimClient } = await importDist('adapters', 'jim-host-process.js');
const { renderReply } = await importDist('adapters', 'jim-terminal.js');
const { openRequest } = await importDist('adapters', 'jim-wire.js');

const cases = [
  ['notes.MD', 'markdown', 'heading', '# Title', '#'],
  ['paper.tex', 'tex', 'command', '\\section{A}', '\\section'],
  ['lib.rs', 'rust', 'source', 'fn main()', 'fn'],
  ['app.ts', 'typescript', 'source', 'const n = 1', 'const'],
  ['a.toml', 'toml', 'config', 'name = 1', 'name'],
  ['index.js', 'javascript', 'source', 'function f()', 'function'],
  ['a.markdown', 'markdown', 'heading', '## Hello', '##'],
  ['LICENSE', 'text', 'plain', '# Title'],
  ['notes.txt', 'text', 'plain', '# Title'],
  ['notes.md.bak', 'text', 'plain', '# Title'],
  ['dir.md/.md', 'text', 'plain', '# Title'],
];

for (const [file, language, render, text, token] of cases) {
  test(`direct file ${file} shares its paint selection with the structural provider`, async () => {
    const reply = {
      requestId: 1, kind: 'projection', text, cursor: 0, register: '', pending: '',
      mode: 'normal', sequence: 0, basis: 'a'.repeat(64), evidence: null,
    };
    const session = jimClient(file, async () => JSON.stringify(reply), async () => {});
    const view = await session.exchange(openRequest(text));
    const projection = await session.projectStructure(async (reading, mode) => {
      assert.equal(reading.text, text);
      return mode;
    });
    const mode = projection.current().value;
    assert.deepEqual(mode, { language, render });
    assert.equal(mode, session.fileMode);
    assert.ok(Object.isFrozen(mode));
    const painted = token ? '\x1b[1m' + token + '\x1b[22m' + text.slice(token.length) : text;
    assert.equal(renderReply(view, 80, session.fileMode).split('\n')[0], painted);
    assert.deepEqual(JSON.parse(renderReply(view, undefined, mode)), reply);
    await session.close();
    assert.equal(projection.current(), undefined);
  });
}
