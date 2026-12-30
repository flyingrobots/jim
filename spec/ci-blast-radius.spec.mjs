import assert from 'node:assert/strict';
import test from 'node:test';

import { buildReferenceGraph } from '../scripts/ci/blast-radius.mjs';

const FILES = Object.freeze({
  'src/app/leaf.ts': 'export const leaf = 1;',
  'src/app/middle.ts': "import { leaf } from './leaf.js';\nexport const middle = leaf;",
  'src/app/lazy.ts': "export const load = async () => import('./leaf.js');",
  'src/app/typed.ts': "import type { Leaf } from './leaf.js';\nexport const typed = 1;",
  'src/app/inline.ts': "import { type Leaf, type Other as Mine } from './leaf.js';\nexport const inline = 1;",
  'src/ui/logo.ts': "const NAME = 'logo.txt';\nconst url = new URL(NAME, import.meta.url);",
  'src/ui/logo.txt': 'JIM',
  'src/ui/parent.ts': "export const isParent = (part) => part === '..' || part === './';",
  'src/ui/mesh.ts': "const url = new URL('./bunny.obj', import.meta.url);",
  'src/ui/bunny.obj': 'v 0 0 0',
  'spec/dist.spec.mjs': "await importDist('app', 'middle.js');",
  'spec/double.spec.mjs': 'await importDist("app", "lazy.js");',
  'spec/typed.spec.mjs': "await importDist('app', 'typed.js');",
  'spec/parent.spec.mjs': "await importDist('ui', 'parent.js');",
  'spec/dotted.spec.mjs': "const parts = 'a.b'.split('.');",
  'spec/inline.spec.mjs': "await importDist('app', 'inline.js');",
  'spec/logo.spec.mjs': "await importDist('ui', 'logo.js');",
  'spec/joined.spec.mjs': "const MODULE = path.join(REPO_ROOT, 'dist', 'app', 'middle.js');",
  'spec/direct.spec.mjs': "import { middle } from '../dist/app/middle.js';",
  'spec/mesh.spec.mjs': "import mesh from '../dist/ui/mesh.js';",
  'spec/directory.spec.mjs': "readdirSync(new URL('../data/', import.meta.url));",
  'spec/computed.spec.mjs': 'await import(`../dist/app/${name}.js`);',
  'spec/spawned.spec.mjs': "spawnSync(process.execPath, ['scripts/tool.mjs']);",
  'spec/npm.spec.mjs': "spawnSync('npm', ['run', 'tool']);",
  'spec/helped.spec.mjs': "import './helper.mjs';",
  'spec/helper.mjs': "import '../dist/app/leaf.js';",
  'spec/alone.spec.mjs': "import test from 'node:test';",
  'scripts/tool.mjs': "import '../dist/app/leaf.js';",
  'data/table.json': '{}',
  'package.json': '{"scripts":{"tool":"node scripts/tool.mjs"}}',
  'unread.bin': '',
});

const graph = buildReferenceGraph(Object.keys(FILES), (path) => FILES[path]);

function specsReaching(path) {
  return graph.dependentsOf(path).filter((name) => name.endsWith('.spec.mjs')).sort();
}

test('a change reaches every spec that loads it, however the spec names the module', () => {
  assert.deepEqual(specsReaching('src/app/middle.ts'), [
    'spec/computed.spec.mjs', 'spec/direct.spec.mjs', 'spec/dist.spec.mjs', 'spec/joined.spec.mjs',
  ]);
});

test('a change reaches specs through imports, lazy imports, helpers, scripts and package scripts', () => {
  assert.deepEqual(specsReaching('src/app/leaf.ts'), [
    'spec/computed.spec.mjs', 'spec/direct.spec.mjs', 'spec/dist.spec.mjs', 'spec/double.spec.mjs',
    'spec/helped.spec.mjs', 'spec/joined.spec.mjs', 'spec/npm.spec.mjs', 'spec/spawned.spec.mjs',
  ]);
});

test('a type-only import carries no runtime effect, so it does not widen the change', () => {
  assert.ok(!specsReaching('src/app/leaf.ts').includes('spec/typed.spec.mjs'));
  assert.ok(!specsReaching('src/app/leaf.ts').includes('spec/inline.spec.mjs'));
  assert.deepEqual(specsReaching('src/app/typed.ts'), ['spec/computed.spec.mjs', 'spec/typed.spec.mjs']);
});

test('assets and directories count as inputs', () => {
  assert.deepEqual(specsReaching('src/ui/bunny.obj'), ['spec/mesh.spec.mjs']);
  assert.deepEqual(specsReaching('src/ui/logo.txt'), ['spec/logo.spec.mjs']);
  assert.deepEqual(specsReaching('data/table.json'), ['spec/directory.spec.mjs']);
});

test('a changed spec reaches itself and nothing else', () => {
  assert.deepEqual(graph.dependentsOf('spec/alone.spec.mjs'), ['spec/alone.spec.mjs']);
});

test('dots alone are a key, a separator or path arithmetic, not a folder that is read', () => {
  assert.ok(!specsReaching('src/app/leaf.ts').includes('spec/parent.spec.mjs'));
  assert.ok(!specsReaching('spec/typed.spec.mjs').includes('spec/dotted.spec.mjs'));
});

test('a path nothing reads has no dependents but itself, and an absent path has none', () => {
  assert.deepEqual(graph.dependentsOf('unread.bin'), ['unread.bin']);
  assert.deepEqual(graph.dependentsOf('src/app/deleted.ts'), []);
});
