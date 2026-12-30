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
  'workspace-input-queue': 'QueuedInput',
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

// Review additions to persistent projections by slot and type. A readonly
// binding can still contain writable state or hold a replacement document.
const slots = {
  QueuedInput: {
    'string': 'bufferId recoveryHead',
    'number': 'requestId',
    'QueuedKey': 'front back',
  },
  QueuedKey: {
    'KeyMsg': 'key',
    'QueuedKey': 'next',
  },
  WorkspaceModel: {
    'QueuedInput': 'queuedInput',
    'I18nPort': 'i18n',
    'string': 'workspaceRoot workspaceSearchRoot cwd activeBufferId gitRoot',
    'readonly FileEntry[]': 'entries',
    'number': [
      'selectedIndex fileHoveredIndex fileExplorerPreviewRequestId textRequestId fileDrawerProgress',
      'graftDrawerProgress quitAfterSaveRequestId settingsFocusIndex graftDiagnosticsRequestId',
      'graftRequestId graftSelectedIndex expandedProjectionLaneIndex sourceHighlightRequestId',
      'sourceHighlightInFlightId columns rows time lastFrameMs frameTimeMs',
    ].join(' '),
    'Readonly<Record<string,FileTreeNode>>': 'fileTree',
    'FileSearchState': 'fileSearch',
    'boolean': [
      'fileSearchEditing fileDrawerOpen graftDrawerOpen notificationLoopActive quitConfirmOpen',
      'footerVisible gutterDimmed settingsOpen leaderCaptureActive leaderCaptureInvalid',
      'settingsDiagnosticsOpen graftDiagnosticsLoading graftLoading sourceHighlightLoading',
      'perfVisible echoBacked graftOutdated',
    ].join(' '),
    'FileExplorerPreview': 'fileExplorerPreview',
    'EditorState': 'editor',
    "Pick<EditorState,'register' | 'registers'>": 'carriedRegisters',
    'WorkspaceBufferRegistry': 'buffers',
    'TextRuntimeProfile': 'textRuntimeProfile',
    'WorkspaceTextAuthority': 'textAuthority',
    'ViewMode': 'viewMode',
    'FocusPane': 'focusPane',
    'NotificationState<WorkspaceMsg>': 'notifications',
    'FooterLayout': 'footerLayout',
    'FilepathStyle': 'filepathStyle',
    'SourceLineNumberMode': 'lineNumberMode',
    'WorkspaceCausalGutterBasis': 'causalGutterBasis',
    'LeaderKey': 'leaderKey',
    'JimSettingsIssue': 'leaderSettingsIssue',
    'JeditTheme': 'jeditTheme',
    'GraftDiagnosticsReport': 'graftDiagnostics',
    'GraftInfo': 'graftInfo',
    'SourceHighlightReading': 'sourceHighlight',
    'SourceHighlightCoverage': 'sourceHighlightCoverage sourceHighlightInFlightCoverage',
    'readonly number[]': 'frameTimeHistory',
    'ProfilerState': 'profiler',
    'WorkspaceCommandLineState': 'commandLine',
    'WorkspaceInlinePanel': 'inlinePanel',
  },
  EditorState: {
    'string': 'path',
    'readonly string[]': 'lines pendingVimKeys',
    'number': 'cursorRow cursorCol scrollRow scrollCol',
    'boolean': 'dirty readOnly',
    'EditorMode': 'mode',
    'PendingNormal': 'pendingNormal',
    'RegisterState': 'register',
    'Readonly<Record<string,RegisterState>>': 'registers',
    'VimRepeatState': 'lastVimEdit',
    'OperatorTextRange': 'lastOperatorRange',
    'Readonly<Record<string,VimMarkState>>': 'marks',
    'VimSearchState': 'lastSearch',
  },
  WorkspaceBufferRecord: {
    'string': 'bufferId pathBinding',
    'WorkspaceTextAuthorityOpened': 'textAuthority',
    'EditorState': 'editorProjection',
    'WorkspaceMaterializationKind': 'materializationState',
    'SourceHighlightReading': 'sourceHighlight',
    'SourceHighlightCoverage': 'sourceHighlightCoverage',
    'GraftInfo': 'graftInfo',
    'boolean': 'graftOutdated',
    'number': 'graftSelectedIndex lastActivatedAt',
  },
  SourceHighlightCoverage: {
    'string': 'path',
    'SourceHighlightBasis': 'basis',
    'number': 'startRow endRow',
  },
  WorkspaceTextAuthorityNone: { 'typeof AUTHORITY_NONE': 'kind', TextRuntimeProfile: 'profile' },
  WorkspaceTextAuthorityPendingOpen: {
    'typeof AUTHORITY_PENDING_OPEN': 'kind',
    TextRuntimeProfile: 'profile',
    number: 'requestId atMs',
    string: 'filePath',
  },
  WorkspaceTextAuthorityObstructed: {
    'typeof AUTHORITY_OBSTRUCTED': 'kind',
    TextRuntimeProfile: 'profile',
    number: 'requestId',
    string: 'filePath',
    RuntimeIssue: 'issue',
  },
  WorkspaceTextAuthorityOpened: {
    'typeof AUTHORITY_OPENED': 'kind',
    'TextRuntimeProfile': 'profile',
    'string': 'filePath bufferId pendingReceiptId lastReceiptId lastCheckpointId lastExportReadingId',
    'boolean': 'readOnly dirty',
    'WorkspaceBufferDurability': 'durability',
    'WorkspaceMaterializationKind': 'materialization',
    'WorkspaceTextHostBasisKind': 'hostBasis',
    'number': 'lastHostRequestId pendingClientSeq blockedByClientSeq',
    'EditorFileFingerprint': 'hostFingerprint',
    'WorkspaceTextReadingCache': 'cache',
    'TextWindowBasis & { readonly cursorAfter?: TextPosition }': 'unobservedTextBasis',
    'WorkspaceTextPendingCommandKind': 'pendingCommandKind',
    'JeditPlannedCommandEvent': 'pendingCommandEvent',
    'EditorMode': 'pendingEditorMode',
    "Pick<EditorState,'register' | 'registers' | 'lastVimEdit' | 'marks' | 'lastSearch'>": 'pendingVimState',
    'WorkspaceTextIntentStatus': 'pendingIntentStatus',
    'RuntimeIssue': 'lastObstruction',
    'JeditCommandEvent': 'lastCommandEvent',
    'TextBufferCausalTransition': 'lastCausalTransition',
  },
  WorkspaceTextReadingCacheBase: {
    'string': 'bufferId readingId',
    'TextWindowBasis': 'textBasis',
    'HotTextWindowProjection': 'projection',
    'JeditTextWindowMaterializationProvenance': 'materialization',
    'readonly string[]': 'lines',
    'WorkspaceTextReadingCoverage': 'coverage',
    'number': 'lineCount startLine returnedLineCount totalLineCount cursorLine viewportLineCount',
    'boolean': 'hasMoreBefore hasMoreAfter truncated',
  },
  WorkspaceTextFullReadingCache: {
    'typeof COVERAGE_FULL': 'coverage',
  },
  WorkspaceTextWindowReadingCache: {
    'typeof COVERAGE_WINDOW': 'coverage',
  },
};

const bases = {
  WorkspaceModel: ['StartupFileModalState', 'WorkspaceCommandLineFilePreviewState'],
  WorkspaceTextFullReadingCache: ['WorkspaceTextReadingCacheBase'],
  WorkspaceTextWindowReadingCache: ['WorkspaceTextReadingCacheBase'],
};

function checkProjection(file, name) {
  const surface = declaration(file, ts.isInterfaceDeclaration, name);
  const parents = surface.heritageClauses?.flatMap((clause) => clause.types.map((type) => type.getText())) ?? [];
  assert.deepEqual(parents, bases[name] ?? [], surface.getText());
  const approved = Object.entries(slots[name]).flatMap(([type, names]) =>
    names.split(' ').map((slot) => slot + ':' + type));
  const actual = surface.members.map((field) => {
    assert.ok(ts.isPropertySignature(field), field.getText());
    assert.ok(field.modifiers?.some((m) => m.kind === ts.SyntaxKind.ReadonlyKeyword), field.getText());
    return field.name.getText() + ':' + field.type.getText().replace(/\s+/g, ' ').replace(/, /g, ',');
  });
  assert.deepEqual(actual.sort(), approved.sort(), name + ' storage changed ' + actual.join(' '));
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
  for (const item of file.statements) {
    if (ts.isImportDeclaration(item) || ts.isExportDeclaration(item)
      || ts.isFunctionDeclaration(item) || ts.isInterfaceDeclaration(item)
      || ts.isTypeAliasDeclaration(item)) continue;
    if (ts.isClassDeclaration(item)) {
      assert.ok(['InvalidEchoTextEvidenceError', 'EchoTextContractHostProcess'].includes(item.name?.text), item.getText());
      for (const member of item.members) {
        assert.ok(!ts.isClassStaticBlockDeclaration(member), member.getText());
        assert.ok(!member.modifiers?.some((m) => m.kind === ts.SyntaxKind.StaticKeyword), member.getText());
      }
      continue;
    }
    assert.ok(ts.isVariableStatement(item), item.getText());
    assert.ok(item.declarationList.flags & ts.NodeFlags.Const, item.getText());
    for (const { initializer } of item.declarationList.declarations) {
      if (!initializer) continue;
      assert.ok(allowedInitializer(initializer, path), item.getText());
    }
  }
  return file;
}

function checkUnion(source, name, members) {
  const alias = declaration(source, ts.isTypeAliasDeclaration, name).type;
  assert.ok(ts.isUnionTypeNode(alias), alias.getText());
  assert.deepEqual(alias.types.map((type) => type.getText()).sort(), [...members].sort());
  for (const member of members) checkProjection(source, member);
}

export function auditTerminal(read) {
  for (const [file, name] of Object.entries(projections)) {
    const source = parse(read, 'app/workspace/' + file);
    if (file === 'workspace-text-authority') {
      checkUnion(source, 'WorkspaceTextAuthority', [
        'WorkspaceTextAuthorityNone', 'WorkspaceTextAuthorityPendingOpen', name, 'WorkspaceTextAuthorityObstructed',
      ]);
      continue;
    }
    checkProjection(source, name);
    if (file === 'workspace-input-queue') checkProjection(source, 'QueuedKey');
    if (file === 'workspace-text-reading-cache') {
      checkUnion(source, 'WorkspaceTextReadingCache', ['WorkspaceTextFullReadingCache', 'WorkspaceTextWindowReadingCache']);
    }
    if (file === 'workspace-buffer-registry') {
      const alias = declaration(source, ts.isTypeAliasDeclaration, 'WorkspaceBufferRegistry');
      assert.equal(alias.type.getText().replace(/\s/g, ''), 'Readonly<Record<string,WorkspaceBufferRecord>>');
    }
  }
  checkProjection(parse(read, 'app/source-highlight-session'), 'SourceHighlightCoverage');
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
