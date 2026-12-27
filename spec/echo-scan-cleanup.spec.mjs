import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { cleanGitEnv } from './git-fixture-helpers.mjs';

const helper = new URL('./echo-scan-fixture.mjs', import.meta.url);
const sentinel = 'echo-no-text-neighbor';
const probe = `
  import assert from 'node:assert/strict';
  import { existsSync } from 'node:fs';
  import test from 'node:test';
  import { fixture, GENERIC } from ${JSON.stringify(helper.href)};

  test('scanner fixture lifetime', () => {
    if (process.env.SCENARIO === 'setup') {
      fixture({ get source() { throw new Error('intentional setup failure'); } });
    }
    const { echo, jedit } = fixture({ 'src/lib.rs': GENERIC });
    assert.ok(existsSync(echo + '/.git'));
    assert.ok(existsSync(jedit + '/.git'));
    if (process.env.SCENARIO === 'assertion') assert.fail('intentional assertion failure');
  });
`;

for (const scenario of ['success', 'assertion', 'setup']) {
  test(`scanner fixture releases its root after ${scenario}`, t => {
    const root = mkdtempSync(path.join(tmpdir(), 'scanner-lifetime-'));
    t.after(() => rmSync(root, { recursive: true }));
    writeFileSync(path.join(root, sentinel), 'untouched');
    const env = cleanGitEnv({ TMPDIR: root, TMP: root, TEMP: root, NODE_DISABLE_COMPILE_CACHE: '1', SCENARIO: scenario });
    delete env.NODE_TEST_CONTEXT;
    const child = spawnSync(process.execPath, ['--input-type=module', '--eval', probe], { env, encoding: 'utf8' });
    const output = child.stdout + child.stderr;
    assert.equal(child.status, scenario === 'success' ? 0 : 1, output);
    if (scenario !== 'success') assert.ok(output.includes(`intentional ${scenario} failure`), output);
    assert.deepEqual(readdirSync(root), [sentinel]);
    assert.equal(readFileSync(path.join(root, sentinel), 'utf8'), 'untouched');
  });
}
