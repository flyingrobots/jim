import { withEchoReceiptLog } from '../dist/adapters/echo-receipt-log-host.js';
import { createWebEchoHost } from './support/web-echo-host.ts';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createWebFileSystem } from '../dist/adapters/web/web-filesystem.js';
import { createWebWorkspaceDependencies } from '../dist/web/web-workspace-deps.js';
import { SOURCE_HIGHLIGHT_ROLE } from '../dist/ports/source-highlighter.js';
import { graftSyntaxSpansToSourceHighlights } from '../dist/adapters/graft-source-highlighter.js';
import { syntaxSpansToSourceHighlights } from '../dist/adapters/syntax-class-roles.js';
import { loadPinnedHighlightWasm, readHighlightWasmManifest } from '../scripts/highlight-wasm.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const WELCOME_PATH = '/workspace/welcome.rs';
const welcomeText = readFileSync(new URL('../web-demo/welcome.rs', import.meta.url), 'utf8');
const wasmPath = (name) => fileURLToPath(new URL(`../node_modules/${name}`, import.meta.url));
const REAL_ASSETS = {
  runtimeWasm: wasmPath('web-tree-sitter/tree-sitter.wasm'),
  grammarWasm: wasmPath('tree-sitter-wasms/out/tree-sitter-rust.wasm'),
};

function browserHost(highlighterAssets) {
  return createWebWorkspaceDependencies({
    echoAuthority: withEchoReceiptLog(createWebEchoHost()),
    fsBundle: createWebFileSystem({ [WELCOME_PATH]: { content: welcomeText } }),
    initialColumns: 80,
    initialRows: 24,
    initialWorkingDirectory: '/workspace',
    highlighterAssets,
  });
}

function windowInput(text) {
  const lineCount = text.split('\n').length;
  return { path: WELCOME_PATH, text, startLine: 0, lineCount, headId: 'head', tick: 0 };
}

function textOf(text, span) {
  const line = text.split('\n')[span.range.start.row] ?? '';
  return line.slice(span.range.start.column, span.range.end.column);
}

function spansWithRole(text, reading, role) {
  return reading.spans.filter((span) => span.role === role).map((span) => textOf(text, span));
}

describe('browser host: Rust syntax highlighting (#636)', () => {
  it('produces keyword, string, comment and function spans for welcome.rs', async () => {
    const host = browserHost(REAL_ASSETS);
    const reading = await host.sourceHighlighter.highlight(windowInput(welcomeText));
    assert.equal(reading.partial, false);
    assert.equal(reading.notice, undefined);
    assert.ok(spansWithRole(welcomeText, reading, SOURCE_HIGHLIGHT_ROLE.Keyword).includes('fn'));
    assert.ok(spansWithRole(welcomeText, reading, SOURCE_HIGHLIGHT_ROLE.Keyword).includes('let'));
    assert.ok(spansWithRole(welcomeText, reading, SOURCE_HIGHLIGHT_ROLE.String).includes('"Jim"'));
    assert.ok(spansWithRole(welcomeText, reading, SOURCE_HIGHLIGHT_ROLE.Comment).includes('// Hey. I\'m Jim.'));
    const functions = spansWithRole(welcomeText, reading, SOURCE_HIGHLIGHT_ROLE.Function);
    assert.ok(functions.includes('main'), 'the definition is a function');
    assert.ok(functions.includes('println'), 'the macro call is a function');
  });

  it('highlights the preview path with the same spans', async () => {
    const host = browserHost(REAL_ASSETS);
    const input = windowInput(welcomeText);
    const full = await host.sourceHighlighter.highlight(input);
    const preview = await host.previewHighlighter.highlightPreview(input);
    assert.deepEqual(preview.spans, full.spans);
  });

  it('keeps spans on their rows and columns after non-ASCII text', async () => {
    const text = 'let é = "x";';
    const reading = await browserHost(REAL_ASSETS).sourceHighlighter.highlight({
      ...windowInput(text), path: '/workspace/a.rs',
    });
    assert.deepEqual(spansWithRole(text, reading, SOURCE_HIGHLIGHT_ROLE.String), ['"x"']);
  });

  it('offsets spans by textStartLine and drops rows outside the window', async () => {
    const text = '// one\nfn two() {}\n// three';
    const reading = await browserHost(REAL_ASSETS).sourceHighlighter.highlight({
      path: '/workspace/a.rs', text, startLine: 11, lineCount: 1, headId: 'h', tick: 0, textStartLine: 10,
    });
    const rows = new Set(reading.spans.map((span) => span.range.start.row));
    assert.ok(rows.has(11), 'the window row is highlighted at its document row');
    assert.ok(!rows.has(10), 'a row before the window is dropped');
  });

  it('leaves a non-Rust file as plain text without loading the parser', async () => {
    const host = browserHost({ runtimeWasm: '/missing/a.wasm', grammarWasm: '/missing/b.wasm' });
    const reading = await host.sourceHighlighter.highlight({ ...windowInput('type User {}'), path: '/workspace/a.graphql' });
    assert.deepEqual(reading.spans, []);
    assert.equal(reading.partial, false);
    assert.equal(reading.notice, undefined);
  });
});

describe('browser host: a parser that cannot load (#636)', () => {
  it('leaves plain text, reports a notice, and does not throw', async () => {
    const host = browserHost({ runtimeWasm: '/missing/a.wasm', grammarWasm: '/missing/b.wasm' });
    const reading = await host.sourceHighlighter.highlight(windowInput(welcomeText));
    assert.deepEqual(reading.spans, []);
    assert.equal(reading.partial, true);
    assert.match(reading.notice ?? '', /Rust highlighting unavailable/);
    const again = await host.previewHighlighter.highlightPreview(windowInput(welcomeText));
    assert.deepEqual(again.spans, []);
  });
});

describe('a host with no served wasm (#636)', () => {
  it('falls back to plain text instead of aborting when no assets are given', async () => {
    const reading = await browserHost(undefined).sourceHighlighter.highlight(windowInput(welcomeText));
    assert.deepEqual(reading.spans, []);
    assert.equal(reading.partial, true);
  });
});

describe('one class-to-role table for both hosts (#636)', () => {
  it('maps every class the same way native and web do', () => {
    assert.equal(graftSyntaxSpansToSourceHighlights, syntaxSpansToSourceHighlights);
    const range = { start: { row: 0, column: 0 }, end: { row: 0, column: 1 } };
    const classes = ['comment', 'function', 'keyword', 'number', 'operator', 'property', 'punctuation', 'string', 'type', 'variable'];
    const mapped = syntaxSpansToSourceHighlights(classes.map((className) => ({ className, range })));
    assert.equal(new Set(mapped.map((span) => span.role)).size, classes.length);
    assert.deepEqual(syntaxSpansToSourceHighlights([{ className: 'nonsense', range }]), []);
  });
});

describe('pinned highlighter wasm (#636)', () => {
  it('pins exactly the runtime and the Rust grammar', () => {
    const names = readHighlightWasmManifest(ROOT).map((entry) => entry.name).sort();
    assert.deepEqual(names, ['tree-sitter-rust.wasm', 'tree-sitter.wasm']);
  });

  it('matches the installed packages byte for byte', () => {
    const loaded = loadPinnedHighlightWasm(ROOT);
    assert.equal(loaded.length, 2);
    for (const file of loaded) assert.ok(file.bytes.length > 0, file.name);
  });
});
