import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';
import {
  GRAFT_COLORFUL_PROSE_MINIMUM_VERSION,
  GRAFT_COLORFUL_NUMERIC_IR_MINIMUM_VERSION,
  GRAFT_COLORFUL_CLI_MINIMUM_VERSION,
  GRAFT_COLORFUL_CLI_BELOW_MINIMUM_VERSION,
  GRAFT_MALFORMED_VERSION,
  FAKE_COLORFUL_VERSION_OUTPUT,
  MISSING_COLORFUL_CLI_NAME,
  MISSING_COLORFUL_TIMEOUT_MS,
  MISSING_COLORFUL_MAX_BUFFER_BYTES,
  DIAGNOSTICS_CWD,
  DIAGNOSTICS_COMMAND,
  DIAGNOSTICS_FAILURE_MESSAGE,
  DIAGNOSTICS_NONZERO_ERROR,
  DIAGNOSTICS_PARSE_OUTPUT,
  PROSE_FIXTURE_TEXT,
  PROSE_KEYWORD_START_COLUMN,
  PROSE_KEYWORD_END_COLUMN,
  PROSE_NUMBER_START_COLUMN,
  PROSE_NUMBER_END_COLUMN,
  semverAtLeast,
  readAdapterSourceFile,
  findFunctionDeclaration,
  nodeHasShellFalseProperty,
  readGraftPackageVersion,
  writeFakeColorfulCli,
  withPathPrefix,
  loadGraftSourceHighlighterModules,
  keywordSpanAtRow,
} from "./graft-source-highlighter-fixtures.mjs";

test('Graft source highlighter dependency version check honors prerelease ordering', () => {
  assert.equal(semverAtLeast('0.10.0-alpha.1', GRAFT_COLORFUL_PROSE_MINIMUM_VERSION), false);
  assert.equal(semverAtLeast('0.10.0', GRAFT_COLORFUL_PROSE_MINIMUM_VERSION), true);
});

test('Graft source highlighter default loader does not rely on a module-level process runner singleton', () => {
  const sourceFile = readAdapterSourceFile();

  const hasModuleLevelProcessRunner = sourceFile.statements.some((statement) => (
    ts.isVariableStatement(statement) &&
    statement.declarationList.declarations.some((declaration) => (
      ts.isIdentifier(declaration.name) &&
      declaration.name.text === 'NODE_PROCESS_RUNNER'
    ))
  ));

  assert.equal(hasModuleLevelProcessRunner, false);
});

test('Graft source highlighter process runner explicitly disables shell execution', () => {
  const sourceFile = readAdapterSourceFile();
  const factory = findFunctionDeclaration(sourceFile, 'createGraftSourceHighlighterProcessRunner');

  assert.equal(nodeHasShellFalseProperty(factory), true);
});

test('Graft source highlighter projects editor-buffer syntax spans through the source highlight port', async () => {
  const { port, adapter } = await loadGraftSourceHighlighterModules();
  let parserReady = false;
  let request;
  const runtime = {
    ensureParserReady: async () => {
      parserReady = true;
    },
    createProjectionBundle: (filePath, content, options) => {
      request = { filePath, content, options };
      return {
        syntax: {
          partial: false,
          spans: [
            {
              className: 'keyword',
              text: 'export',
              range: { start: { row: 1, column: 0 }, end: { row: 1, column: 6 } },
            },
            {
              className: 'variable',
              text: 'ready',
              range: { start: { row: 1, column: 13 }, end: { row: 1, column: 18 } },
            },
          ],
        },
      };
    },
  };

  const highlighter = adapter.createGraftSourceHighlighter({
    loadRuntime: async () => runtime,
  });

  const result = await highlighter.highlight({
    path: 'src/app.ts',
    text: 'const local = true;\nexport const ready = local;\n',
    startLine: 1,
    lineCount: 2,
    headId: 'head-1',
    tick: 7,
  });

  assert.equal(parserReady, true);
  assert.deepEqual(request, {
    filePath: 'src/app.ts',
    content: 'const local = true;\nexport const ready = local;\n',
    options: {
      basis: { kind: 'editor_head', headId: 'head-1', tick: 7 },
      viewport: {
        start: { row: 1, column: 0 },
        end: { row: 3, column: 0 },
      },
    },
  });
  assert.equal(result.path, 'src/app.ts');
  assert.equal(result.partial, false);
  assert.equal(result.spans.length, 2);
  assert.equal(result.spans[0].role, port.SOURCE_HIGHLIGHT_ROLE.Keyword);
  assert.deepEqual(result.spans[0].range, {
    start: { row: 1, column: 0 },
    end: { row: 1, column: 6 },
  });
  assert.equal(result.spans[1].role, port.SOURCE_HIGHLIGHT_ROLE.Variable);
});

test('Graft source highlighter preserves bounded projection basis and global line coordinates', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  let request;
  const highlighter = adapter.createGraftSourceHighlighter({
    loadRuntime: async () => ({
      ensureParserReady: async () => undefined,
      createProjectionBundle: (filePath, content, options) => {
        request = { filePath, content, options };
        return { syntax: { spans: [keywordSpanAtRow(0)] } };
      },
    }),
  });
  const projection = {
    basisHeadId: 'head:causal',
    byteRange: { startByte: 120, endByte: 126 },
    text: 'export',
    support: [{
      leafId: 'leaf:1', blobId: 'blob:1', contentHash: 'hash:1',
      byteRange: { startByte: 120, endByte: 126 },
    }],
  };

  const result = await highlighter.highlight({
    path: 'src/window.ts', text: projection.text, startLine: 24, lineCount: 1,
    headId: projection.basisHeadId, tick: 8, textStartLine: 24, projection,
  });

  assert.equal(request.options.basis.headId, projection.basisHeadId);
  assert.deepEqual(request.options.viewport, {
    start: { row: 0, column: 0 }, end: { row: 1, column: 0 },
  });
  assert.deepEqual(result.spans[0].range, {
    start: { row: 24, column: 0 }, end: { row: 24, column: 6 },
  });
});

test('Graft source highlighter dependency includes released Colorful prose support', async () => {
  await ensureDistBuilt();

  assert.equal(
    semverAtLeast(readGraftPackageVersion(), GRAFT_COLORFUL_PROSE_MINIMUM_VERSION),
    true,
  );
  const graft = await import('@flyingrobots/graft');
  assert.equal(typeof graft.createColorfulCliProseProjector, 'function');
  assert.equal(graft.COLORFUL_CLI_MINIMUM_VERSION, GRAFT_COLORFUL_CLI_MINIMUM_VERSION);
});

test('Graft source highlighter maps Colorful prose spans from text buffers', async () => {
  const { port, adapter } = await loadGraftSourceHighlighterModules();
  const runtime = {
    ensureParserReady: async () => undefined,
    createProjectionBundle: () => ({
      syntax: {
        partial: false,
        spans: [
          {
            className: 'keyword',
            text: 'ship',
            range: { start: { row: 0, column: 0 }, end: { row: 0, column: 4 } },
          },
          {
            className: 'number',
            text: '7',
            range: { start: { row: 0, column: 10 }, end: { row: 0, column: 11 } },
          },
          {
            className: 'punctuation',
            text: '.',
            range: { start: { row: 0, column: 11 }, end: { row: 0, column: 12 } },
          },
          {
            className: 'string',
            text: '"clear"',
            range: { start: { row: 1, column: 0 }, end: { row: 1, column: 7 } },
          },
        ],
      },
    }),
  };

  const highlighter = adapter.createGraftSourceHighlighter({
    loadRuntime: async () => runtime,
  });

  const result = await highlighter.highlight({
    path: 'notes.txt',
    text: 'ship it in 7.\n"clear"\n',
    startLine: 0,
    lineCount: 2,
    headId: 'head-prose',
    tick: 9,
  });

  assert.equal(result.path, 'notes.txt');
  assert.equal(result.partial, false);
  assert.deepEqual(
    result.spans.map((span) => span.role),
    [
      port.SOURCE_HIGHLIGHT_ROLE.Keyword,
      port.SOURCE_HIGHLIGHT_ROLE.Number,
      port.SOURCE_HIGHLIGHT_ROLE.Punctuation,
      port.SOURCE_HIGHLIGHT_ROLE.String,
    ],
  );
});

test('Graft source highlighter returns a partial reading when projection throws', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  const highlighter = adapter.createGraftSourceHighlighter({
    loadRuntime: async () => ({
      ensureParserReady: async () => undefined,
      createProjectionBundle: () => {
        throw new Error(DIAGNOSTICS_FAILURE_MESSAGE);
      },
    }),
  });

  const result = await highlighter.highlight({
    path: 'notes.txt',
    text: PROSE_FIXTURE_TEXT,
    startLine: 0,
    lineCount: 1,
    headId: 'head-prose',
    tick: 9,
  });

  assert.equal(result.path, 'notes.txt');
  assert.equal(result.partial, true);
  assert.deepEqual(result.spans, []);
  assert.match(result.notice, new RegExp(DIAGNOSTICS_FAILURE_MESSAGE));
});

test('Graft source highlighter process runner normalizes missing CLI output streams', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'jedit-missing-colorful-cli-'));
  const runner = adapter.createGraftSourceHighlighterProcessRunner();

  try {
    const result = runner.run({
      command: path.join(tempDirectory, MISSING_COLORFUL_CLI_NAME),
      args: ['--version'],
      cwd: REPO_ROOT,
      timeoutMs: MISSING_COLORFUL_TIMEOUT_MS,
      maxBufferBytes: MISSING_COLORFUL_MAX_BUFFER_BYTES,
    });

    assert.equal(result.status, null);
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, '');
    assert.equal(result.error instanceof Error, true);
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});

test('Graft diagnostics report the parser, Graft, and Colorful CLI posture', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  const requests = [];
  const diagnostics = adapter.createGraftDiagnosticsPort({
    cwd: DIAGNOSTICS_CWD,
    command: DIAGNOSTICS_COMMAND,
    processRunner: {
      run(request) {
        requests.push(request);
        return Promise.resolve({
          status: 0,
          stdout: FAKE_COLORFUL_VERSION_OUTPUT,
          stderr: '',
        });
      },
    },
    loadRuntime: async () => ({
      GRAFT_VERSION: GRAFT_COLORFUL_NUMERIC_IR_MINIMUM_VERSION,
      COLORFUL_CLI_MINIMUM_VERSION: GRAFT_COLORFUL_CLI_MINIMUM_VERSION,
      isParserReady: () => false,
    }),
  });

  const report = await diagnostics.loadDiagnostics();

  assert.equal(report.title, 'Graft diagnostics');
  assert.equal(report.summary, 'Colorful prose projection is active.');
  assert.deepEqual(requests, [{
    command: DIAGNOSTICS_COMMAND,
    args: ['--version'],
    cwd: DIAGNOSTICS_CWD,
    timeoutMs: 5000,
      maxBufferBytes: 65536,
    }]);
  assert.deepEqual(
    report.rows.map((row) => [row.label, row.value, row.status]),
    [
      ['Graft package', GRAFT_COLORFUL_NUMERIC_IR_MINIMUM_VERSION, 'ok'],
      ['Parser runtime', 'cold', 'warn'],
      ['Colorful command', DIAGNOSTICS_COMMAND, 'ok'],
      ['Colorful minimum', GRAFT_COLORFUL_CLI_MINIMUM_VERSION, 'ok'],
      ['Colorful CLI', GRAFT_COLORFUL_CLI_MINIMUM_VERSION, 'ok'],
      ['Prose projection', 'active', 'ok'],
    ],
  );
});

test('Graft diagnostics report Colorful version probe and projection failures', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  const scenarios = [
    {
      name: 'nonzero',
      result: { status: 2, stdout: '', stderr: DIAGNOSTICS_NONZERO_ERROR },
      summary: 'Colorful prose projection is inactive.',
      row: ['Colorful CLI', 'unavailable', 'error', DIAGNOSTICS_NONZERO_ERROR],
    },
    {
      name: 'parse',
      result: { status: 0, stdout: DIAGNOSTICS_PARSE_OUTPUT, stderr: '' },
      summary: 'Colorful prose projection is inactive.',
      row: ['Colorful CLI', 'unavailable', 'error', DIAGNOSTICS_PARSE_OUTPUT],
    },
    {
      name: 'below-minimum',
      result: { status: 0, stdout: `colorful ${GRAFT_COLORFUL_CLI_BELOW_MINIMUM_VERSION}`, stderr: '' },
      summary: 'Colorful prose projection is inactive.',
      row: ['Prose projection', 'inactive', 'warn', GRAFT_COLORFUL_CLI_MINIMUM_VERSION],
    },
  ];

  for (const scenario of scenarios) {
    const diagnostics = adapter.createGraftDiagnosticsPort({
      cwd: DIAGNOSTICS_CWD,
      command: DIAGNOSTICS_COMMAND,
      processRunner: {
        run: async () => scenario.result,
      },
      loadRuntime: async () => ({
        GRAFT_VERSION: GRAFT_COLORFUL_NUMERIC_IR_MINIMUM_VERSION,
        COLORFUL_CLI_MINIMUM_VERSION: GRAFT_COLORFUL_CLI_MINIMUM_VERSION,
        isParserReady: () => true,
      }),
    });

    const report = await diagnostics.loadDiagnostics();
    const row = report.rows.find((candidate) => candidate.label === scenario.row[0]);

    assert.equal(report.summary, scenario.summary, scenario.name);
    assert.equal(row.value, scenario.row[1], scenario.name);
    assert.equal(row.status, scenario.row[2], scenario.name);
    assert.match(row.detail, new RegExp(scenario.row[3]), scenario.name);
  }
});

test('Graft diagnostics fail closed for malformed runtime minimum and old Graft support', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  const diagnostics = adapter.createGraftDiagnosticsPort({
    cwd: DIAGNOSTICS_CWD,
    command: DIAGNOSTICS_COMMAND,
    processRunner: {
      run: async () => ({
        status: 0,
        stdout: FAKE_COLORFUL_VERSION_OUTPUT,
        stderr: '',
      }),
    },
    loadRuntime: async () => ({
      GRAFT_VERSION: GRAFT_COLORFUL_PROSE_MINIMUM_VERSION,
      COLORFUL_CLI_MINIMUM_VERSION: GRAFT_MALFORMED_VERSION,
      isParserReady: () => true,
    }),
  });

  const report = await diagnostics.loadDiagnostics();
  const graftRow = report.rows.find((row) => row.label === 'Graft package');
  const minimumRow = report.rows.find((row) => row.label === 'Colorful minimum');
  const projectionRow = report.rows.find((row) => row.label === 'Prose projection');

  assert.equal(report.summary, 'Colorful prose projection is inactive.');
  assert.equal(graftRow.status, 'error');
  assert.match(graftRow.detail, new RegExp(GRAFT_COLORFUL_NUMERIC_IR_MINIMUM_VERSION));
  assert.equal(minimumRow.status, 'error');
  assert.match(minimumRow.detail, new RegExp(GRAFT_MALFORMED_VERSION));
  assert.equal(projectionRow.value, 'inactive');
  assert.equal(projectionRow.status, 'warn');
});

test('Graft diagnostics failedDiagnostics maps the failure request message', async () => {
  const { adapter } = await loadGraftSourceHighlighterModules();
  const diagnostics = adapter.createGraftDiagnosticsPort();

  const report = diagnostics.failedDiagnostics({ message: DIAGNOSTICS_FAILURE_MESSAGE });

  assert.equal(report.summary, 'Graft diagnostics failed.');
  assert.deepEqual(report.rows, [{
    label: 'Prose projection',
    value: 'unavailable',
    status: 'error',
    detail: DIAGNOSTICS_FAILURE_MESSAGE,
  }]);
});

test('Graft source highlighter uses Colorful CLI prose projection for text buffers by default', async () => {
  const { port, adapter } = await loadGraftSourceHighlighterModules();
  const tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'jedit-colorful-cli-'));
  writeFakeColorfulCli(tempDirectory);

  try {
    await withPathPrefix(tempDirectory, async () => {
      const highlighter = adapter.createGraftSourceHighlighter();

      const result = await highlighter.highlight({
        path: 'notes.txt',
        text: PROSE_FIXTURE_TEXT,
        startLine: 0,
        lineCount: 1,
        headId: 'head-prose',
        tick: 10,
      });

      assert.equal(result.path, 'notes.txt');
      assert.equal(result.partial, false);
      assert.deepEqual(result.spans, [
        {
          role: port.SOURCE_HIGHLIGHT_ROLE.Keyword,
          range: {
            start: { row: 0, column: PROSE_KEYWORD_START_COLUMN },
            end: { row: 0, column: PROSE_KEYWORD_END_COLUMN },
          },
        },
        {
          role: port.SOURCE_HIGHLIGHT_ROLE.Number,
          range: {
            start: { row: 0, column: PROSE_NUMBER_START_COLUMN },
            end: { row: 0, column: PROSE_NUMBER_END_COLUMN },
          },
        },
      ]);
    });
  } finally {
    fs.rmSync(tempDirectory, { recursive: true, force: true });
  }
});
