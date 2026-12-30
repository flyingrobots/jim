import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { auditHost, auditTerminal } from './product-text-authority.mjs';

const source = (path) => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const native = (name) => source('native/jedit-echo-host/src/' + name + '.rs');
const terminal = (name) => source('src/' + name + '.ts');

test('T2 only the graph stores document state in the native host', () => {
  auditHost(native);
});

test('T2 terminal keeps a read-only projection and a stateless session', () => {
  auditTerminal(terminal);
});

function mutate(read, file, marker, addition) {
  return (path) => {
    const text = read(path);
    if (path !== file) return text;
    assert.ok(text.includes(marker), marker);
    return text.replace(marker, marker + addition);
  };
}

test('T2 rejects a private copy even under an unrelated field name', () => {
  for (const [file, marker] of [
    ['host', 'struct JeditEchoHost {'],
    ['bounded_read', 'struct Session {'],
    ['history', 'struct Active {'],
    ['authored', 'struct Declared {'],
  ]) {
    assert.throws(() => auditHost(mutate(native, file, marker, ' shadow: Vec<u8>,')), /shadow/);
  }
});

test('T2 rejects writable terminal storage and captured session state', () => {
  for (const [file, marker, addition] of [
    ['app/workspace/model', 'readonly cwd: string;', ' shadow: string;'],
    ['app/workspace/editor/model', 'interface EditorState {', ' readonly shadow: string[];'],
    ['app/workspace/workspace-buffer-registry', 'interface WorkspaceBufferRecord {', ' shadow: string;'],
    ['app/source-highlight-session', 'interface SourceHighlightCoverage {', ' readonly shadow: string;'],
    ['app/workspace/workspace-text-authority', 'interface WorkspaceTextAuthorityOpened {', ' shadow: Map<string,string>;'],
    ['adapters/echo-text-contract-host-process', '#nextRequestId = 1;', ' #shadow = "";'],
    ['adapters/workspace-production-text-session', '): ProductionTextSession {', ' let shadow = "";'],
  ]) {
    assert.throws(() => auditTerminal(mutate(terminal, file, marker, addition)), /shadow/);
  }
});

test('T2 rejects redirected native storage and ambient copies', () => {
  const redirected = (path) => native(path).replace('history: crate::history::Session,', 'history: String,');
  assert.throws(() => auditHost(redirected), /history/);
  const global = 'static SHADOW: Mutex<String> = Mutex::new(String::new());';
  assert.throws(() => auditHost((path) => native(path) + global), /SHADOW/);
  assert.throws(() => auditTerminal((path) => terminal(path) + 'let shadow = "";'), /shadow/);
});

test('T2 disallows a second document replaced wholesale in immutable model updates', () => {
  const extra = mutate(terminal, 'app/workspace/editor/model', 'interface EditorState {', ' readonly shadow: string;');
  assert.throws(() => auditTerminal(extra), /shadow/);
});

test('T2 distinguishes test-only evidence from persistent runtime fields', () => {
  const extra = mutate(native, 'authored', 'struct Declared {', ' #[cfg(test)] trace: Option<Hash>,');
  auditHost(extra);
  const live = mutate(native, 'authored', 'struct Declared {', ' #[cfg(not(test))] shadow: String,');
  assert.throws(() => auditHost(live), /shadow/);
});

test('T2 catches a changed field type inside a nested host session', () => {
  const redirected = (path) => native(path).replace('buffer: NodeId,', 'buffer: (NodeId,String),');
  assert.throws(() => auditHost(redirected), /buffer/);
});

test('T2 catches module storage created by a call', () => {
  const extra = (path) => terminal(path) + 'const shadow = Object.seal({text:""});';
  assert.throws(() => auditTerminal(extra), /shadow/);
});

for (const cache of ['WorkspaceTextFullReadingCache', 'WorkspaceTextWindowReadingCache']) {
  test('T2 protects the concrete projection ' + cache, () => {
    const marker = 'interface ' + cache + ' extends WorkspaceTextReadingCacheBase {';
    const extra = mutate(terminal, 'app/workspace/workspace-text-reading-cache', marker, ' shadow?: string;');
    assert.throws(() => auditTerminal(extra), /shadow/);
  });
}

test('T2 rejects a document captured by a default session parameter', () => {
  const captured = (path) => terminal(path)
    .replace('host: EchoTextContractHostPort,', 'host: EchoTextContractHostPort, shadow = { text: "" },')
    .replace('=> openBuffer(host, request),', '=> { shadow.text = request.initialText; return openBuffer(host, request); },');
  assert.throws(() => auditTerminal(captured), /shadow/);
});

test('T2 rejects a session object with its own mutable document slot', () => {
  const captured = (path) => terminal(path).replace('openBuffer: (request:', 'shadow: {text:""}, openBuffer: (request:');
  assert.throws(() => auditTerminal(captured), /shadow/);
});

test('T2 rejects thread-local host storage', () => {
  const global = 'std::thread_local! { static SHADOW: std::cell::RefCell<String> = std::cell::RefCell::new(String::new()); }';
  assert.throws(() => auditHost((file) => native(file) + global), /SHADOW/);
});

test('T2 rejects constructor parameter properties in the transport', () => {
  const extra = mutate(terminal, 'adapters/echo-text-contract-host-process',
    'constructor(options: EchoTextContractHostProcessOptions', ', private shadow = ""');
  assert.throws(() => auditTerminal(extra), /shadow/);
});

test('T2 rejects a second copy inside an existing transport slot', () => {
  const redirected = (path) => terminal(path).replace("#stderr = '';", "#stderr = {log:'', shadow:''};");
  assert.throws(() => auditTerminal(redirected), /shadow/);
});

test('T2 rejects writable buffer storage even behind a readonly field', () => {
  for (const type of ['Uint16Array', 'Int32Array', 'Uint8ClampedArray', 'BigUint64Array',
    'globalThis.Float64Array', 'ArrayBuffer', 'SharedArrayBuffer', 'DataView', 'WeakMap<object, string>']) {
    const extra = mutate(terminal, 'app/workspace/editor/model', 'interface EditorState {', ' readonly shadow?: ' + type + ';');
    assert.throws(() => auditTerminal(extra), /shadow/, type);
  }
});

test('T2 rejects writable text through inheritance and nested intersections', () => {
  for (const [target, change] of [
    ['interface EditorState {', "interface EditorState extends Partial<Record<'draft', string>> {"],
    ['readonly lines: readonly string[];', 'readonly lines: readonly string[] & { draft?: string };'],
  ]) {
    const extra = (path) => terminal(path).replace(target, change);
    assert.throws(() => auditTerminal(extra), /draft/);
  }
});

test('T2 rejects writable copies through indexed access to the observed lines', () => {
  const extra = mutate(terminal, 'app/workspace/editor/model', 'interface EditorState {',
    " readonly shadow?: { current: EditorState['lines'] };");
  assert.throws(() => auditTerminal(extra), /shadow/);
});

test('T2 rejects module assignments and static session storage', () => {
  for (const statement of ['openBuffer.shadow = "";', 'class DocumentCopy { static shadow = ""; }']) {
    const extra = (path) => path === 'adapters/workspace-production-text-session'
      ? terminal(path) + statement
      : terminal(path);
    assert.throws(() => auditTerminal(extra), /shadow/);
  }
});

for (const [file, type] of [
  ['workspace-text-reading-cache', 'WorkspaceTextReadingCache'],
  ['workspace-text-authority', 'WorkspaceTextAuthority'],
  ['workspace-buffer-registry', 'WorkspaceBufferRegistry'],
]) {
  test('T2 rejects writable state added to the ' + type + ' alias', () => {
    const extra = (path) => {
      if (path !== 'app/workspace/' + file) return terminal(path);
      const [start, rest] = terminal(path).split('export type ' + type + ' =');
      const end = rest.indexOf(';');
      return start + 'export type ' + type + ' = (' + rest.slice(0, end) + ') & { draft?: string }' + rest.slice(end);
    };
    assert.throws(() => auditTerminal(extra), /draft/);
  });
}

test('T2 rejects independent text in every non-open authority variant', () => {
  for (const suffix of ['None', 'PendingOpen', 'Obstructed']) {
    const extra = mutate(terminal, 'app/workspace/workspace-text-authority',
      'interface WorkspaceTextAuthority' + suffix + ' {', ' draft?: string;');
    assert.throws(() => auditTerminal(extra), /draft/);
  }
});

test('T2 rejects document storage inside queued input', () => {
  const extra = mutate(terminal, 'app/workspace/workspace-input-queue',
    'interface QueuedInput {', ' readonly shadow: string;');
  assert.throws(() => auditTerminal(extra), /shadow/);
});

test('pending Vim metadata cannot retain the entire editor', () => {
  const path = 'app/workspace/workspace-text-authority';
  const field = 'readonly pendingVimState?:';
  const sourceText = terminal(path);
  const widened = sourceText.replace(/readonly pendingVimState\?: [^;]+;/, field + ' EditorState;');
  assert.notEqual(widened, sourceText);
  assert.throws(() => auditTerminal(name => name === path ? widened : terminal(name)), /pendingVimState:EditorState/);
});

test('T2 rejects independent storage or writable links in pending key nodes', () => {
  const path = 'app/workspace/workspace-input-queue';
  const sourceText = terminal(path);
  for (const [slot, replacement] of [
    ['readonly key: KeyMsg;', 'readonly key: EditorState;'],
    ['readonly next?: QueuedKey;', 'next?: QueuedKey;'],
    ['interface QueuedKey {', 'interface QueuedKey { readonly shadow: string;'],
  ]) {
    const changed = sourceText.replace(slot, replacement);
    assert.notEqual(changed, sourceText);
    assert.throws(() => auditTerminal(name => name === path ? changed : terminal(name)), /key:EditorState|next\?|shadow/);
  }
});
