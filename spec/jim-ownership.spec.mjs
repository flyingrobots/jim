import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const rust = path => source('native/jedit-echo-host/src/' + path)
  .split('#[cfg(test)]')[0].replace(/\/\/[^\n]*/gu, '');
const stages = ['request', 'observe', 'decide', 'apply', 'settle', 'resolve'];
const release = rust('jim/release.rs');
const packages = stages.map(name => readFileSync(new URL('../edict/jim/packages/' + name + '.cbor', import.meta.url)));

// Guard the direct-file dependency boundary. Workspace commands still exist
// outside this path. Process tests exercise both actual sides of this wire.
const dependencies = new Set([
  'node:fs', 'node:path', 'node:child_process', 'node:crypto', 'zod', '@flyingrobots/bijou',
  './jim-wire.js', './jim-host-process.js', './adapters/jim-terminal.js',
]);

function inspectTerminal(text) {
  const file = ts.createSourceFile('terminal.ts', text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) assert.ok(dependencies.has(node.moduleSpecifier.text), 'external command path');
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.text === 'require')) {
      assert.ok(dependencies.has(node.arguments[0]?.text), 'dynamic fallback');
    }
    if (ts.isStringLiteralLike(node)) assert.doesNotMatch(node.text, /^(?:x|replace)$/iu, 'terminal command selection');
    if (ts.isStringLiteralLike(node) || ts.isIdentifier(node)) {
      assert.doesNotMatch(node.text, /^(?:delete|operation|patch|command)$|replaceRange|deleteChar|runJeditWorkspace|vimCommand/iu,
        'terminal command selection');
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}

function inspectNative(text) {
  assert.doesNotMatch(text, /["']x["']|replace_?range|delete_?char|plan_?edit|plan_replace|MutationPlan|edit_?schedule|start_?byte|insert_?text/iu,
    'native command planning');
  assert.doesNotMatch(text, /JeditEchoHost|HostRequest|::authored|::contract|::host::|fallback/iu, 'legacy fallback');
  assert.doesNotMatch(text, /build_.*package\s*\(|ExecutableOperationPackage\s*\{|encode_.*package\s*\(/u, 'handcrafted package');
}

// The compiler harness independently compares each fixture to a verified
// build. Here check the bytes, ordering and pin actually used at admission.
function inspectRelease(text, bytes) {
  const paths = [...text.matchAll(/include_bytes!\s*\(\s*"([^"]+)"\s*\)/gu)].map(match => match[1]);
  assert.deepEqual(paths, stages.map(name => '../../../../edict/jim/packages/' + name + '.cbor'), 'compiler fixtures');
  const digest = createHash('sha256');
  for (const component of bytes) digest.update(createHash('sha256').update(component).digest());
  assert.equal(text.match(/const SHA256:\s*&str\s*=\s*"([a-f0-9]{64})"/u)?.[1], digest.digest('hex'), 'release digest');
  const compact = text.replace(/\s+/gu, '');
  assert.match(compact, /forcomponentin\[ENTRY\]\.into_iter\(\)\.chain\(STAGES\)\.chain\(\[RESOLVE\]\)\{hash\.update\(Sha256::digest\(component\)\)/u,
    'complete digest input');
  assert.match(compact, /ifhex::encode\(hash\.finalize\(\)\)!=SHA256\{returnErr\(/u, 'reject bad pin');
  assert.match(compact, /EchoOperationAdmissionPolicy::exact\(echo_operation_package_id_v1\(bytes\)\.as_hash\(\),/u, 'exact package identity');
  const admit = compact.slice(compact.indexOf('fnadmit('));
  assert.match(admit, /verify\(\)\?;.*?policy\(ENTRY,.*?\.with_effect_sequence\(STAGES\.map\(pin\)\)/u, 'verified stage chain');
  assert.match(admit, /admit_echo_operation_package\(&sequence,ENTRY\.to_vec\(\)\)/u, 'admitted entry bytes');
  assert.match(admit, /admit_echo_operation_package\(&terminal,RESOLVE\.to_vec\(\)\)/u, 'admitted resolver bytes');
}

test('direct-file input has no command interpreter or workspace fallback', () => {
  const main = source('src/main.ts');
  const direct = main.match(/else if [^{]+\{([\s\S]*?)\n\} else \{/u)?.[1];
  assert.match(direct, /runJim\(/u);
  inspectTerminal(direct);
  for (const adapter of ['terminal', 'wire', 'host-process']) inspectTerminal(source('src/adapters/jim-' + adapter + '.ts'));
});

test('native direct-file admission forwards the key to the pinned observer without a planner', () => {
  const session = rust('jim.rs');
  for (const path of ['jim_process.rs', 'jim/state.rs', 'jim/release.rs']) inspectNative(rust(path));
  inspectNative(session);
  assert.match(session, /\("key",\s*b\(self\.key\)\)/u);
  assert.match(session, /\.release\s*\.request\s*\.invocation\(/u);
  const entry = rust('main.rs');
  assert.match(entry, /return jim_process::serve\(/u);
  assert.ok(entry.indexOf('return jim_process::serve') < entry.indexOf('JeditEchoHost::open'), 'route before workspace');
});

test('the exact six compiler fixtures are pinned before admission', () => {
  inspectRelease(release, packages);
});

for (const [name, inspect, mutation, reason] of [
  ['command', inspectTerminal, "if (event.key === 'x') send(event)", /terminal command selection/u],
  ['operation tag', inspectTerminal, "send({ kind: 'replace' })", /terminal command selection/u],
  ['direct operation', inspectTerminal, 'host.replaceRange(edit)', /terminal command selection/u],
  ['static import', inspectTerminal, "import { select } from './planner.js'", /external command path/u],
  ['dynamic import', inspectTerminal, "await import('./main-workspace.js')", /dynamic fallback/u],
  ['native key', inspectNative, 'if event.key == "x" { plan(); }', /native command planning/u],
  ['native range', inspectNative, 'let edit = ReplaceRange::new(range);', /native command planning/u],
  ['native planner', inspectNative, 'rope::plan_replace(input)?', /native command planning/u],
  ['planner with reason', inspectNative, 'plan_replace_with_reason(input)?', /native command planning/u],
  ['mutation plan', inspectNative, 'let plan: MutationPlan = action;', /native command planning/u],
  ['workspace', inspectNative, 'JeditEchoHost::open(dir)?', /legacy fallback/u],
  ['package builder', inspectNative, 'build_observer_package(input)', /handcrafted package/u],
]) {
  test('ownership guard rejects ' + name, () => assert.throws(() => inspect(mutation), reason));
}

for (const [name, before, after, reason] of [
  ['substituted fixture', '/apply.cbor', '/manual.cbor', /compiler fixtures/u],
  ['omitted verification', 'verify()?;', '', /verified stage chain/u],
  ['incomplete digest', '.chain(STAGES)', '', /complete digest input/u],
  ['ignored mismatch', '!= SHA256', '== SHA256', /reject bad pin/u],
  ['unbound policy', 'EchoOperationAdmissionPolicy::exact', 'EchoOperationAdmissionPolicy::new', /exact package identity/u],
  ['changed stages', 'STAGES.map(pin)', 'stages', /verified stage chain/u],
  ['caller entry', 'ENTRY.to_vec()', 'caller', /admitted entry bytes/u],
  ['caller resolver', 'RESOLVE.to_vec()', 'caller', /admitted resolver bytes/u],
]) {
  test('release guard rejects ' + name, () => {
    assert.throws(() => inspectRelease(release.replace(before, after), packages), reason);
  });
}

test('a changed compiler artifact invalidates the release pin', () => {
  const replacement = packages.with(stages.indexOf('decide'), Buffer.from('handwritten'));
  assert.throws(() => inspectRelease(release, replacement), /release digest/u);
});
