import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import Parser from 'web-tree-sitter';
import ts from 'typescript';

await Parser.init();
const grammar = createRequire(import.meta.url).resolve('tree-sitter-wasms/out/tree-sitter-rust.wasm');
const rust = await Parser.Language.load(grammar);

// Review every new persistent slot, including opaque types and nested sessions.
// Request payloads and temporary operation values are deliberately out of scope.
const stores = {
  host: {
    JeditEchoHost: [
      'host:TrustedRuntimeHost', 'authored:crate::authored::Declared', 'worldline_id:WorldlineId',
      'bounded_reads:BoundedReadSessions', 'history:crate::history::Session',
    ].join(' '),
  },
  authored: {
    Declared: 'grant:Hash digest:String coordinate:String authority:Hash budget:EchoOperationBudgetV1 identity:Hash',
  },
  history: {
    Session: 'active:Option<Active>',
    Active: 'observer:Observer grant:Grant binding:String worldline:WorldlineId buffer:NodeId pending:Option<Pending>',
    Pending: 'view:View handle:String cursor:Continuation',
  },
  bounded_read: {
    BoundedReadSessions: 'wal_root:PathBuf sessions:BTreeMap<String,Session>',
    Session: [
      'host:TrustedRuntimeHost', 'head:WriterHeadKey', 'installed:InstalledEchoOperation',
      'grant_identity:[u8;32]', 'opening:BTreeMap<[u8;32],EchoOperationEvaluationBasisV1>', 'pending:BTreeSet<[u8;32]>',
    ].join(' '),
  },
};

function checkFields(name, fields, allowed) {
  assert.deepEqual(fields.sort(), allowed.split(' ').sort(), name + ' storage changed ' + fields.join(' '));
}

function productionField(field) {
  if (field.type !== 'field_declaration') return false;
  let attribute = field.previousNamedSibling;
  while (attribute?.type === 'attribute_item') {
    if (attribute.text.replace(/\s/g, '') === '#[cfg(test)]') return false;
    attribute = attribute.previousNamedSibling;
  }
  return true;
}

function checkStruct(root, name, allowed) {
  const structs = root.descendantsOfType('struct_item')
    .filter((item) => item.childForFieldName('name').text === name);
  assert.equal(structs.length, 1, name);
  const fields = structs[0].childForFieldName('body').namedChildren
    .filter(productionField)
    .map((field) => {
      const slot = field.childForFieldName('name').text;
      return slot + ':' + field.childForFieldName('type').text.replace(/\s/g, '');
    });
  checkFields(name, fields, allowed);
}

export function auditHost(read) {
  const parser = new Parser();
  parser.setLanguage(rust);
  try {
    for (const [file, contracts] of Object.entries(stores)) {
      const tree = parser.parse(read(file));
      try {
        assert.ok(!tree.rootNode.hasError(), file);
        for (const item of tree.rootNode.descendantsOfType('static_item')) {
          assert.fail(item.text);
        }
        for (const item of tree.rootNode.descendantsOfType('macro_invocation')) {
          const target = item.childForFieldName('macro').text;
          assert.notEqual(target.split('::').at(-1), 'thread_local', item.text);
        }
        for (const [name, allowed] of Object.entries(contracts)) {
          checkStruct(tree.rootNode, name, allowed);
        }
      } finally {
        tree.delete();
      }
    }
  } finally {
    parser.delete();
  }
}

const projections = {
  model: 'WorkspaceModel',
  'editor/model': 'EditorState',
  'workspace-buffer-registry': 'WorkspaceBufferRecord',
  'workspace-text-authority': 'WorkspaceTextAuthorityOpened',
  'workspace-text-reading-cache': 'WorkspaceTextReadingCacheBase',
};

function declaration(file, predicate, name) {
  const items = file.statements.filter((item) => predicate(item) && item.name?.text === name);
  assert.equal(items.length, 1, name);
  return items[0];
}

// Even a readonly string can become an alternative draft via object spread.
const scalarText = {
  WorkspaceModel: ['workspaceRoot', 'workspaceSearchRoot', 'cwd', 'activeBufferId', 'gitRoot'],
  EditorState: ['path', 'lines', 'pendingVimKeys'],
  WorkspaceBufferRecord: ['bufferId', 'pathBinding'],
  WorkspaceTextAuthorityOpened: [
    'filePath', 'bufferId', 'pendingReceiptId', 'lastReceiptId', 'lastCheckpointId', 'lastExportReadingId',
  ],
  WorkspaceTextReadingCacheBase: ['bufferId', 'readingId', 'lines'],
};

const MUTABLE_STORAGE = /^(?:(?:(?:Big)?(?:Int|Uint)|Float)\d+(?:Clamped)?Array|(?:Shared)?ArrayBuffer|Array|Buffer|DataView|(?:Weak)?(?:Map|Set))$/;

const bases = {
  WorkspaceModel: ['StartupFileModalState', 'WorkspaceCommandLineFilePreviewState'],
  WorkspaceTextFullReadingCache: ['WorkspaceTextReadingCacheBase'],
  WorkspaceTextWindowReadingCache: ['WorkspaceTextReadingCacheBase'],
};

const indexedFields = {
  'WorkspaceModel.fileTree': 'Readonly<Record<string,FileTreeNode>>',
  'EditorState.registers': 'Readonly<Record<string,RegisterState>>',
  'EditorState.marks': 'Readonly<Record<string,VimMarkState>>',
};

function textShape(name, field) {
  const slot = field.name.getText();
  const indexed = indexedFields[name + '.' + slot];
  if (indexed) return indexed;
  if (!(scalarText[name] ?? []).includes(slot)) return undefined;
  return ['lines', 'pendingVimKeys'].includes(slot) ? 'readonlystring[]' : 'string';
}

function checkProjection(file, name) {
  const surface = declaration(file, ts.isInterfaceDeclaration, name);
  const parents = surface.heritageClauses?.flatMap((clause) => clause.types.map((type) => type.getText())) ?? [];
  assert.deepEqual(parents, bases[name] ?? [], surface.getText());
  for (const field of surface.members) {
    assert.ok(ts.isPropertySignature(field), field.getText());
    assert.ok(field.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword), field.getText());
    const approved = textShape(name, field);
    if (approved) {
      assert.equal(field.type.getText().replace(/\s/g, ''), approved, field.getText());
      continue;
    }
    function inspect(node) {
      assert.notEqual(node.kind, ts.SyntaxKind.StringKeyword, field.getText());
      assert.ok(!ts.isIntersectionTypeNode(node) || field.name.getText() === 'unobservedTextBasis', field.getText());
      if (ts.isArrayTypeNode(node)) {
        assert.equal(node.parent.operator, ts.SyntaxKind.ReadonlyKeyword, field.getText());
      }
      if (ts.isTypeReferenceNode(node)) {
        const ref = node.typeName;
        const type = ts.isIdentifier(ref) ? ref.text : ref.right.text;
        assert.doesNotMatch(type, MUTABLE_STORAGE, field.getText());
      }
      ts.forEachChild(node, inspect);
    }
    inspect(field.type);
  }
}

function allowedInitializer(node, path) {
  if (ts.isLiteralExpression(node) || ts.isPropertyAccessExpression(node)) return true;
  if (!ts.isCallExpression(node)) return false;
  const target = node.expression.getText();
  if (target === 'Object.freeze') {
    let value = node.arguments[0];
    if (ts.isAsExpression(value) || ts.isSatisfiesExpression(value)) value = value.expression;
    return ts.isObjectLiteralExpression(value) && value.properties.every((entry) =>
      ts.isPropertyAssignment(entry) && (ts.isIdentifier(entry.initializer)
        || ts.isLiteralExpression(entry.initializer) || ts.isPropertyAccessExpression(entry.initializer)));
  }
  if (path === 'adapters/echo-text-contract-host-process') {
    let root = node;
    while (ts.isCallExpression(root) || ts.isPropertyAccessExpression(root)) root = root.expression;
    return ts.isIdentifier(root) && ['z', 'BufferEvidenceSchema'].includes(root.text);
  }
  return ts.isPropertyAccessExpression(node.expression) && ts.isStringLiteral(node.expression.expression)
    && node.expression.name.text === 'repeat';
}

function parse(read, path) {
  const file = ts.createSourceFile(path + '.ts', read(path), ts.ScriptTarget.Latest, true);
  assert.equal(file.parseDiagnostics.length, 0, path);
  for (const item of file.statements.filter(ts.isVariableStatement)) {
    assert.ok(item.declarationList.flags & ts.NodeFlags.Const, item.getText());
    for (const { initializer } of item.declarationList.declarations) {
      if (!initializer) continue;
      assert.ok(allowedInitializer(initializer, path), item.getText());
    }
  }
  return file;
}

export function auditTerminal(read) {
  for (const [file, name] of Object.entries(projections)) {
    const source = parse(read, 'app/workspace/' + file);
    checkProjection(source, name);
    if (file === 'workspace-text-reading-cache') {
      checkProjection(source, 'WorkspaceTextFullReadingCache');
      checkProjection(source, 'WorkspaceTextWindowReadingCache');
    }
  }
  const adapter = parse(read, 'adapters/echo-text-contract-host-process');
  const process = declaration(adapter, ts.isClassDeclaration, 'EchoTextContractHostProcess');
  checkTransport(process);
  const session = parse(read, 'adapters/workspace-production-text-session');
  const factory = declaration(session, ts.isFunctionDeclaration, 'createWorkspaceProductionTextSession');
  checkSessionFactory(factory);
}

function checkTransport(adapter) {
  assert.ok(!adapter.heritageClauses?.some((clause) => clause.token === ts.SyntaxKind.ExtendsKeyword));
  const constructors = adapter.members.filter(ts.isConstructorDeclaration);
  assert.equal(constructors.length, 1);
  soleParameter(constructors[0], 'options');
  const [options] = constructors[0].parameters;
  assert.ok(!ts.isParameterPropertyDeclaration(options, constructors[0]), options.getText());
  assert.equal(options.type.getText(), 'EchoTextContractHostProcessOptions');
  const fields = adapter.members.filter(ts.isPropertyDeclaration);
  const contracts = [
    'readonly history = historyAdapter((request) => this.#send(request));',
    'readonly #child: ChildProcessWithoutNullStreams;',
    'readonly #pending = new Map<number, PendingRequest>();',
    '#nextRequestId = 1;',
    '#terminalError: string | null = null;',
    "#stderr = '';",
  ];
  const shape = (code) => code.replace(/\s/g, '');
  assert.deepEqual(fields.map((m) => shape(m.getText())).sort(), contracts.map(shape).sort());
}

function soleParameter(fn, name) {
  assert.equal(fn.parameters.length, 1, fn.getText());
  const [param] = fn.parameters;
  assert.equal(param.name.getText(), name, fn.getText());
  assert.ok(!param.initializer && !param.dotDotDotToken, param.getText());
}

// A session only delegates. Even Object.freeze leaves nested objects mutable.
function checkSessionFactory(factory) {
  soleParameter(factory, 'host');
  assert.equal(factory.parameters[0].type.getText(), 'EchoTextContractHostPort');
  assert.equal(factory.body.statements.length, 1, factory.body.getText());
  const [result] = factory.body.statements;
  assert.ok(ts.isReturnStatement(result));
  const call = result.expression;
  assert.ok(ts.isCallExpression(call) && call.expression.getText() === 'Object.freeze', result.getText());
  assert.equal(call.arguments.length, 1);
  const [session] = call.arguments;
  assert.ok(ts.isObjectLiteralExpression(session), session.getText());
  for (const member of session.properties) {
    assert.ok(ts.isPropertyAssignment(member) && ts.isIdentifier(member.name), member.getText());
    const delegate = member.initializer;
    assert.ok(ts.isArrowFunction(delegate), member.getText());
    soleParameter(delegate, 'request');
    const invocation = delegate.body;
    assert.ok(ts.isCallExpression(invocation) && ts.isIdentifier(invocation.expression), member.getText());
    const args = invocation.arguments.map((arg) => arg.getText());
    assert.equal(args.length, 2, member.getText());
    assert.equal(args[1], 'request', member.getText());
    assert.match(args[0], /^(host|ProductionTextObstructionCodes\.\w+)$/, member.getText());
  }
}
