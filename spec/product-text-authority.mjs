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
    Declared: 'grant digest coordinate authority budget identity',
  },
  history: {
    Session: 'active',
    Active: 'observer grant binding worldline buffer pending',
    Pending: 'view handle cursor',
  },
  bounded_read: {
    BoundedReadSessions: 'wal_root sessions',
    Session: 'host head installed grant_identity opening pending',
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
      if (name !== 'JeditEchoHost') return slot;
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

function checkProjection(file, name) {
  for (const field of declaration(file, ts.isInterfaceDeclaration, name).members) {
    assert.ok(ts.isPropertySignature(field), field.getText());
    assert.ok(field.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword), field.getText());
    function inspect(node) {
      if (node.kind === ts.SyntaxKind.StringKeyword) {
        const container = node.parent;
        if (ts.isTypeReferenceNode(container) && container.typeName.getText() === 'Record'
          && container.typeArguments?.[0] === node) return;
        assert.ok(scalarText[name].includes(field.name.getText()), field.getText());
      }
      if (ts.isArrayTypeNode(node)) {
        assert.equal(node.parent.operator, ts.SyntaxKind.ReadonlyKeyword, field.getText());
      }
      if (ts.isTypeReferenceNode(node)) {
        assert.doesNotMatch(node.typeName.getText(), /^(Array|Map|Set|Uint8Array|Buffer)$/, field.getText());
      }
      ts.forEachChild(node, inspect);
    }
    inspect(field.type);
  }
}

function parse(read, path) {
  const file = ts.createSourceFile(path + '.ts', read(path), ts.ScriptTarget.Latest, true);
  assert.equal(file.parseDiagnostics.length, 0, path);
  for (const item of file.statements.filter(ts.isVariableStatement)) {
    assert.ok(item.declarationList.flags & ts.NodeFlags.Const, item.getText());
    for (const { initializer } of item.declarationList.declarations) {
      if (!initializer) continue;
      assert.ok(!ts.isNewExpression(initializer) && !ts.isArrayLiteralExpression(initializer)
        && !ts.isObjectLiteralExpression(initializer), item.getText());
    }
  }
  return file;
}

export function auditTerminal(read) {
  for (const [file, name] of Object.entries(projections)) {
    checkProjection(parse(read, 'app/workspace/' + file), name);
  }
  const adapter = parse(read, 'adapters/echo-text-contract-host-process');
  const process = declaration(adapter, ts.isClassDeclaration, 'EchoTextContractHostProcess');
  checkFields('transport', process.members.filter(ts.isPropertyDeclaration).map((m) => m.name.getText()),
    'history #child #pending #nextRequestId #terminalError #stderr');
  const session = parse(read, 'adapters/workspace-production-text-session');
  const factory = declaration(session, ts.isFunctionDeclaration, 'createWorkspaceProductionTextSession');
  assert.equal(factory.body.statements.length, 1, factory.body.getText());
  assert.ok(ts.isReturnStatement(factory.body.statements[0]));
}
