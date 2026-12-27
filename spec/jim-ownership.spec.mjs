import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';

const source = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const rustSource = path => source('native/jedit-echo-host/src/' + path).replace(/\/\/[^\n]*/gu, '');
const rust = path => rustSource(path).split('#[cfg(test)]')[0];
const stages = ['request', 'observe', 'decide', 'apply', 'settle', 'resolve'];
const release = rustSource('jim/release.rs');
const branchStages = stages.map(name => 'branch' + name[0].toUpperCase() + name.slice(1));
const packages = [...stages, ...branchStages].map(name => readFileSync(new URL('../edict/jim/packages/' + name + '.cbor', import.meta.url)));

// Guard every import at the terminal entry point.
const dependencies = new Set([
  'node:buffer', 'node:util', 'node:fs', 'node:path', 'node:child_process', 'node:crypto', 'zod', '@flyingrobots/bijou',
  './adapters/jedit-startup-cli.js', './jim-wire.js', './jim-host-process.js', './adapters/jim-terminal.js',
]);

function inspectAuthority(node) {
  if (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) {
    assert.notEqual(node.text, 'JEDIT_ECHO_HOST_BIN', 'host override');
    assert.doesNotMatch(node.text, /^(?:fakeHost|mockTransport|localText|shadowBuffer|textAuthority)$/iu, 'independent authority');
  }
  if (ts.isBinaryExpression(node) && ts.isAssignmentOperator(node.operatorToken.kind)) {
    assert.doesNotMatch(node.left.getText(), /(?:\.|\[['"])(?:text|receipt|evidence|basis|register)\b/u, 'optimistic mutation');
  }
  if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) {
    const schema = new Map([['text', 'Text'], ['receipt', 'Digest'], ['evidence', 'Evidence.nullable()']]);
    const expected = schema.get(node.name.text);
    const field = node.name.text === 'evidence' && node.initializer?.getText() === 'Evidence';
    const call = node.parent.parent;
    if (field && ts.isCallExpression(call) && call.expression.getText() === 'z.strictObject' &&
      node.parent.getText().includes('kind: z.literal(EDIT)')) return;
    if (expected) assert.equal(node.initializer?.getText(), expected, 'synthetic projection');
  }
}

function inspectTerminal(text, adapter) {
  const file = ts.createSourceFile('terminal.ts', text, ts.ScriptTarget.Latest, true);
  function visit(node) {
    inspectAuthority(node);
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
      const selectsMode = adapter === 'terminal' || adapter === 'host-process';
      const fileMode = selectsMode && ts.isImportDeclaration(node) && node.moduleSpecifier.text === './jim-file-mode.js';
      if (node.moduleSpecifier && !fileMode) assert.ok(dependencies.has(node.moduleSpecifier.text), 'external command path');
    }
    if (ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword || node.expression.text === 'require')) {
      assert.ok(dependencies.has(node.arguments[0]?.text), 'dynamic fallback');
    }
    if (ts.isStringLiteralLike(node)) assert.doesNotMatch(node.text, /^(?:x|~|\x60|replace)$/iu, 'terminal command selection');
    if (ts.isStringLiteralLike(node) || ts.isIdentifier(node)) {
      assert.doesNotMatch(node.text, /^(?:delete|operation|patch|command)$|replaceRange|deleteChar|runJeditWorkspace|vimCommand/iu,
        'terminal command selection');
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}

function inspectNative(text) {
  assert.doesNotMatch(text, /planner_callback|install_callback|invoke_callback/iu, 'native callback');
  assert.doesNotMatch(text, /["'][x~\x60]["']|replace_?range|delete_?char|plan_?edit|plan_replace|MutationPlan|edit_?schedule|start_?byte|insert_?text/iu,
    'native command planning');
  assert.doesNotMatch(text, /JeditEchoHost|HostRequest|::authored|::contract|::host::|fallback/iu, 'legacy fallback');
  assert.doesNotMatch(text, /build_.*package\s*\(|ExecutableOperationPackage\s*\{|encode_.*package\s*\(/u, 'handcrafted package');
}

// The compiler harness independently compares each fixture to a verified
// build. Here check the bytes, ordering and pin actually used at admission.
function inspectRelease(text, bytes) {
  const paths = [...text.matchAll(/include_bytes!\s*\(\s*"([^"]+)"\s*\)/gu)].map(match => match[1]);
  assert.deepEqual(paths, [...stages, ...branchStages].map(name => '../../../../edict/jim/packages/' + name + '.cbor'), 'compiler fixtures');
  const pins = [...text.matchAll(/sha256:\s*"([a-f0-9]{64})"/gu)].map(match => match[1]);
  assert.deepEqual(pins, [bytes.slice(0, stages.length), bytes.slice(stages.length)].map(components => {
    const digest = createHash('sha256');
    for (const component of components) digest.update(createHash('sha256').update(component).digest());
    return digest.digest('hex');
  }), 'release digest');
  const compact = text.replace(/\s+/gu, '');
  assert.ok(compact.includes(
    'forcomponentin[bundle.entry].into_iter().chain(bundle.stages).chain([bundle.resolve]){hash.update(Sha256::digest(component))'),
    'complete digest input');
  assert.match(compact, /ifhex::encode\(hash\.finalize\(\)\)!=bundle\.sha256\{returnErr\(/u, 'reject bad pin');
  assert.match(compact, /EchoOperationAdmissionPolicy::exact\(echo_operation_package_id_v1\(bytes\)\.as_hash\(\),/u, 'exact package identity');
  const admit = compact.slice(compact.indexOf('fnadmit('));
  assert.ok(admit.includes(
    'letbundle=ifbranched{BRANCH}else{LEAF};verify(&bundle)?;admit_sequence(realm,head,state,bundle)}fnadmit_sequence('),
    'verified stage chain');
  assert.match(admit, /policy\(bundle\.entry,bundle\.request_name,authority,bundle\.total\)\.with_effect_sequence\(bundle\.stages\.map\(pin\)\)/u,
    'admitted stage chain');
  assert.match(admit, /#\[cfg\(test\)\]modobstruction;/u, 'test-only obstruction release');
  assert.match(admit, /admit_echo_operation_package\(&sequence,bundle\.entry\.to_vec\(\)\)/u, 'admitted entry bytes');
  assert.match(admit, /admit_echo_operation_package\(&terminal,bundle\.resolve\.to_vec\(\)\)/u, 'admitted resolver bytes');
}

function inspectStartup(main) {
  const file = ts.createSourceFile('main.ts', main, ts.ScriptTarget.Latest, true);
  const route = file.statements.at(-1);
  assert.ok(ts.isIfStatement(route) && ts.isIfStatement(route.elseStatement), 'separate startup routes');
  const files = route.elseStatement;
  assert.equal(files.expression.getText(), 'process.argv.length > CLI_OFFSET', 'file argument boundary');
  assert.ok(files.thenStatement.getText().includes('await runJim(process.argv.slice(CLI_OFFSET))'), 'file entry');
  const workspace = files.elseStatement;
  assert.ok(ts.isBlock(workspace), 'workspace entry');
  assert.deepEqual(workspace.statements.map(statement => statement.getText()), [
    "const { runJeditWorkspace } = await import('./main-workspace.js');",
    'await runJeditWorkspace();',
  ], 'workspace entry');
  // Only the no-argument block is exempt from the direct-file import guard.
  inspectTerminal(main.slice(0, workspace.getStart()) + '{}');
}

function inspectDispatch(entry) {
  const main = entry.slice(entry.indexOf('fn main()'));
  assert.match(entry, /const JIM_FLAG: &str = "--jim";/u, 'direct flag');
  assert.match(main, /if let Some\(flag\) = args.next\(\) \{\s*anyhow::ensure!\(\s*flag == JIM_FLAG && args.next\(\).is_none\(\)/u,
    'only the direct flag');
  const endpoint = 'return jim_process::serve(root.as_deref(), io::stdin().lock(), io::stdout().lock());';
  const end = main.indexOf(endpoint);
  assert.notEqual(end, -1, 'direct return');
  inspectNative(main.slice(0, end));
  assert.match(main.slice(end + endpoint.length), /^\s*\}\s*let wal_root = [^;]+;\s*let mut host = JeditEchoHost::open/u,
    'dispatch before workspace');
}

test('direct-file input has no command interpreter or workspace fallback', () => {
  inspectStartup(source('src/main.ts'));
  for (const adapter of ['terminal', 'wire', 'host-process']) inspectTerminal(source('src/adapters/jim-' + adapter + '.ts'), adapter);
});

test('native direct-file admission forwards the key to the pinned observer without a planner', () => {
  const session = rust('jim.rs');
  const key = rust('jim/key.rs');
  for (const path of ['jim_process.rs', 'jim/state.rs', 'jim/release.rs']) inspectNative(rust(path));
  inspectNative(session);
  inspectNative(key);
  assert.match(key, /\("key",\s*b\(self\.key\)\)/u);
  assert.match(session, /\.release\s*\.request\s*\.invocation\(/u);
  inspectDispatch(rust('main.rs'));
});

test('both six-package compiler releases are pinned before admission', () => {
  inspectRelease(release, packages);
});

for (const [name, inspect, mutation, reason] of [
  ['file fallback', inspectStartup, source('src/main.ts').replace('await runJim(', "await import('./main-workspace.js'); await runJim("),
    /dynamic fallback/u],
  ['argument inversion', inspectStartup, source('src/main.ts').replace('length >', 'length <'), /file argument boundary/u],
  ['implicit native fallback', inspectDispatch, rust('main.rs').replace('return jim_process', 'jim_process'), /direct return/u],
  ['extra flags', inspectDispatch, rust('main.rs').replace('args.next().is_none()', 'true'), /only the direct flag/u],
  ['command', inspectTerminal, "if (event.key === 'x') send(event)", /terminal command selection/u],
  ['toggle', inspectTerminal, "if (event.key === '~') send(event)", /terminal command selection/u],
  ['native toggle', inspectNative, 'if event.key == "~" { plan(); }', /native command planning/u],
  ['operation tag', inspectTerminal, "send({ kind: 'replace' })", /terminal command selection/u],
  ['direct operation', inspectTerminal, 'host.replaceRange(edit)', /terminal command selection/u],
  ['static import', inspectTerminal, "import { select } from './planner.js'", /external command path/u],
  ['file mode in wire', text => inspectTerminal(text, 'wire'), "import './jim-file-mode.js'", /external command path/u],
  ['dynamic file mode', text => inspectTerminal(text, 'terminal'), "await import('./jim-file-mode.js')", /dynamic fallback/u],
  ['reexported file mode', text => inspectTerminal(text, 'terminal'), "export * from './jim-file-mode.js'", /external command path/u],
  ['dynamic import', inspectTerminal, "await import('./main-workspace.js')", /dynamic fallback/u],
  ['host override', inspectTerminal, "spawn(process.env.JEDIT_ECHO_HOST_BIN)", /host override/u],
  ['fake transport', inspectTerminal, "const host = fakeHost()", /independent authority/u],
  ['local text', inspectTerminal, "let localText = reply.text", /independent authority/u],
  ['optimistic edit', inspectTerminal, "reply.text = next", /optimistic mutation/u],
  ['synthetic reply', inspectTerminal, "display({ ...reply, text: predicted })", /synthetic projection/u],
  ['manufactured receipt', inspectTerminal, "return { receipt: generateReceipt() }", /synthetic projection/u],
  ['native callback', inspectNative, "install_planner_callback(callback)", /native callback/u],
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
  ['omitted verification', 'verify(&bundle)?;', '', /verified stage chain/u],
  ['incomplete digest', '.chain(bundle.stages)', '', /complete digest input/u],
  ['ignored mismatch', '!= bundle.sha256', '== bundle.sha256', /reject bad pin/u],
  ['unbound policy', 'EchoOperationAdmissionPolicy::exact', 'EchoOperationAdmissionPolicy::new', /exact package identity/u],
  ['changed stages', 'state, bundle)', 'state, caller)', /verified stage chain/u],
  ['changed effect pins', 'stages.map(pin)', 'caller', /admitted stage chain/u],
  ['production obstruction release', '#[cfg(test)]', '', /test-only obstruction release/u],
  ['caller entry', 'bundle.entry.to_vec()', 'caller', /admitted entry bytes/u],
  ['caller resolver', 'bundle.resolve.to_vec()', 'caller', /admitted resolver bytes/u],
]) {
  test('release guard rejects ' + name, () => {
    assert.throws(() => inspectRelease(release.replace(before, after), packages), reason);
  });
}

test('a changed compiler artifact invalidates the release pin', () => {
  const replacement = packages.with(stages.indexOf('decide'), Buffer.from('handwritten'));
  assert.throws(() => inspectRelease(release, replacement), /release digest/u);
  assert.throws(() => inspectRelease(release, packages.with(stages.length, packages[0])), /release digest/u);
});
