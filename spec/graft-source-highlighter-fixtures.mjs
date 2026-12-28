import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import semver from 'semver';
import ts from 'typescript';
import { REPO_ROOT, ensureDistBuilt } from './dist-helpers.mjs';

const PORT_PATH = path.join(REPO_ROOT, 'dist', 'ports', 'source-highlighter.js');

const ADAPTER_PATH = path.join(REPO_ROOT, 'dist', 'adapters', 'graft-source-highlighter.js');

const ADAPTER_SOURCE_PATH = path.join(REPO_ROOT, 'src', 'adapters', 'graft-source-highlighter.ts');

const GRAFT_PACKAGE_PATH = path.join(REPO_ROOT, 'node_modules', '@flyingrobots', 'graft', 'package.json');

const GRAFT_COLORFUL_PROSE_MINIMUM_VERSION = '0.10.0';

const GRAFT_COLORFUL_NUMERIC_IR_MINIMUM_VERSION = '0.10.1';

const GRAFT_COLORFUL_CLI_MINIMUM_VERSION = '0.2.1';

const GRAFT_COLORFUL_CLI_BELOW_MINIMUM_VERSION = '0.2.0';

const GRAFT_MALFORMED_VERSION = 'not-semver';

const COLORFUL_CONTRACT_VERSION = 'colorful.syntax/v1';

const COLORFUL_VOCABULARY_HASH = 'sha256:c3709c173d632bd18385b991f63dc3ac09cdba582bc05550f0376db24117bbe1';

const FAKE_COLORFUL_CLI_NAME = 'colorful';

const FAKE_COLORFUL_VERSION_OUTPUT = `colorful ${GRAFT_COLORFUL_CLI_MINIMUM_VERSION}`;

const FAKE_COLORFUL_IR_COMMAND = 'ir';

const FAKE_COLORFUL_STDIN_PATH = '-';

const FAKE_COLORFUL_USAGE_EXIT_STATUS = 64;

const EXECUTABLE_MODE = 0o755;

const MISSING_COLORFUL_CLI_NAME = 'missing-colorful-cli';

const MISSING_COLORFUL_TIMEOUT_MS = 1000;

const MISSING_COLORFUL_MAX_BUFFER_BYTES = 1024;

const DIAGNOSTICS_CWD = '/repo';

const DIAGNOSTICS_COMMAND = 'colorful-test';

const DIAGNOSTICS_FAILURE_MESSAGE = 'adapter exploded';

const DIAGNOSTICS_NONZERO_ERROR = 'colorful command failed';

const DIAGNOSTICS_PARSE_OUTPUT = 'colorful dev';

const PROSE_FIXTURE_TEXT = 'Now is 7.';

const PROSE_KEYWORD_START_COLUMN = 4;

const PROSE_KEYWORD_END_COLUMN = 6;

const PROSE_NUMBER_START_COLUMN = 7;

const PROSE_NUMBER_END_COLUMN = 8;

const PROSE_PUNCTUATION_START_COLUMN = 8;

const PROSE_PUNCTUATION_END_COLUMN = 9;

function semverAtLeast(actual, minimum) {
  return semver.gte(actual, minimum);
}

function readAdapterSourceFile() {
  return ts.createSourceFile(
    ADAPTER_SOURCE_PATH,
    fs.readFileSync(ADAPTER_SOURCE_PATH, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
}

function findFunctionDeclaration(sourceFile, functionName) {
  for (const statement of sourceFile.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.name != null &&
      statement.name.text === functionName
    ) {
      return statement;
    }
  }
  assert.fail(`expected ${functionName} function declaration`);
}

function nodeHasShellFalseProperty(node) {
  let found = false;

  function visit(child) {
    if (
      ts.isPropertyAssignment(child) &&
      ts.isIdentifier(child.name) &&
      child.name.text === 'shell' &&
      child.initializer.kind === ts.SyntaxKind.FalseKeyword
    ) {
      found = true;
      return;
    }
    ts.forEachChild(child, visit);
  }

  visit(node);
  return found;
}

function readGraftPackageVersion() {
  const packageJson = JSON.parse(fs.readFileSync(GRAFT_PACKAGE_PATH, 'utf8'));
  assert.equal(typeof packageJson.version, 'string');
  return packageJson.version;
}

function writeFakeColorfulCli(directory) {
  const executablePath = path.join(directory, FAKE_COLORFUL_CLI_NAME);
  const script = `#!/usr/bin/env node
const { createHash } = require('node:crypto');
const fs = require('node:fs');

const args = process.argv.slice(2);

function contentHash(content) {
  return \`sha256:\${createHash('sha256').update(content).digest('hex')}\`;
}

if (args.length === 1 && args[0] === '--version') {
  console.log(${JSON.stringify(FAKE_COLORFUL_VERSION_OUTPUT)});
  process.exit(0);
}

if (args.length === 2 && args[0] === ${JSON.stringify(FAKE_COLORFUL_IR_COMMAND)} && args[1] === ${JSON.stringify(FAKE_COLORFUL_STDIN_PATH)}) {
  const content = fs.readFileSync(0, 'utf8');
  const bytes = Buffer.from(content, 'utf8');
  process.stdout.write(JSON.stringify({
    contractVersion: ${JSON.stringify(COLORFUL_CONTRACT_VERSION)},
    schemaHash: 'sha256:test-schema',
    vocabularyHash: ${JSON.stringify(COLORFUL_VOCABULARY_HASH)},
    source: {
      unitId: 'notes.txt',
      contentHash: contentHash(content),
      utf8ByteLength: bytes.byteLength,
    },
    tokens: [
      {
        occurrenceId: 1,
        byteRange: { startUtf8: ${String(PROSE_KEYWORD_START_COLUMN)}, endUtf8: ${String(PROSE_KEYWORD_END_COLUMN)} },
        tokenKind: 'WORD',
        lexicalClass: 'FUNCTION',
        functionKind: null,
      },
      {
        occurrenceId: 2,
        byteRange: { startUtf8: ${String(PROSE_NUMBER_START_COLUMN)}, endUtf8: ${String(PROSE_NUMBER_END_COLUMN)} },
        tokenKind: 'NUMBER',
        lexicalClass: null,
        functionKind: null,
      },
      {
        occurrenceId: 3,
        byteRange: { startUtf8: ${String(PROSE_PUNCTUATION_START_COLUMN)}, endUtf8: ${String(PROSE_PUNCTUATION_END_COLUMN)} },
        tokenKind: 'PUNCTUATION',
        lexicalClass: null,
        functionKind: null,
      },
    ],
    structure: [
      {
        nodeId: 0,
        kind: 'PARAGRAPH',
        byteRange: { startUtf8: 0, endUtf8: bytes.byteLength },
        depth: 0,
        childNodeIds: [1],
      },
      {
        nodeId: 1,
        kind: 'SENTENCE',
        byteRange: { startUtf8: 0, endUtf8: bytes.byteLength },
        depth: 1,
        childNodeIds: [],
      },
    ],
  }));
  process.exit(0);
}

console.error(\`unsupported fake colorful invocation: \${args.join(' ')}\`);
process.exit(${String(FAKE_COLORFUL_USAGE_EXIT_STATUS)});
`;
  fs.writeFileSync(executablePath, script);
  fs.chmodSync(executablePath, EXECUTABLE_MODE);
}

async function withPathPrefix(directory, action) {
  const originalPath = process.env.PATH;
  process.env.PATH = originalPath == null ? directory : `${directory}${path.delimiter}${originalPath}`;
  try {
    return await action();
  } finally {
    if (originalPath == null) {
      delete process.env.PATH;
    } else {
      process.env.PATH = originalPath;
    }
  }
}

async function loadGraftSourceHighlighterModules() {
  await ensureDistBuilt();

  return {
    port: await import(pathToFileURL(PORT_PATH).href),
    adapter: await import(pathToFileURL(ADAPTER_PATH).href),
  };
}

function keywordSpanAtRow(row) {
  return {
    className: 'keyword', text: 'export',
    range: { start: { row, column: 0 }, end: { row, column: 6 } },
  };
}

export {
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
};
