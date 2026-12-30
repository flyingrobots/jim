import type {
  PreviewHighlighter,
  PreviewHighlightInput,
  SourceHighlightInput,
  SourceHighlightReading,
  SourceHighlighter,
} from '../../ports/source-highlighter.js';
import { syntaxSpansToSourceHighlights, type SyntaxSpan } from '../syntax-class-roles.js';
import { collectRustSyntaxSpans } from './rust-syntax-classifier.js';

/** Where the two WebAssembly files live: URLs in the browser, paths under Node. */
export interface WebRustHighlighterAssets {
  readonly runtimeWasm: string;
  readonly grammarWasm: string;
}

export interface WebRustHighlighterOptions {
  readonly assets?: WebRustHighlighterAssets;
}

export const WEB_HIGHLIGHT_WASM_DIRECTORY = './wasm/';
export const WEB_HIGHLIGHT_RUNTIME_WASM = 'tree-sitter.wasm';
export const WEB_HIGHLIGHT_RUST_WASM = 'tree-sitter-rust.wasm';

const RUST_EXTENSION = '.rs';
const FIRST_LINE = 0;
const HTTP_URL = /^https?:\/\//;
const NO_WASM_DIRECTORY = 'no served wasm directory outside a browser page';
const FAILURE_PREFIX = 'Rust highlighting unavailable';

class HighlighterAssetError extends Error {}

interface RustParser {
  parse(text: string): readonly SyntaxSpan[];
}

function defaultAssets(): WebRustHighlighterAssets {
  // Outside a page (a Node host, a test) there is no served wasm directory.
  if (!HTTP_URL.test(import.meta.url)) {
    throw new HighlighterAssetError(NO_WASM_DIRECTORY);
  }
  const base = new URL(WEB_HIGHLIGHT_WASM_DIRECTORY, import.meta.url);
  return {
    runtimeWasm: new URL(WEB_HIGHLIGHT_RUNTIME_WASM, base).href,
    grammarWasm: new URL(WEB_HIGHLIGHT_RUST_WASM, base).href,
  };
}


/**
 * A page URL is fetched here, so a missing file is an ordinary error that falls
 * back to plain text. Anything else (a path under Node) is handed to the parser.
 */
async function readAsset(location: string): Promise<Uint8Array | string> {
  if (!HTTP_URL.test(location)) {
    return location;
  }
  const response = await fetch(location);
  if (!response.ok) {
    throw new HighlighterAssetError(`${location}: HTTP ${response.status}`);
  }
  return new Uint8Array(await response.arrayBuffer());
}

/** Loaded on first use, so the parser and grammar never weigh on the first paint. */
async function loadRustParser(assets: WebRustHighlighterAssets): Promise<RustParser> {
  const [runtimeWasm, grammarWasm] = await Promise.all([readAsset(assets.runtimeWasm), readAsset(assets.grammarWasm)]);
  const runtime = (await import('web-tree-sitter')).default;
  await runtime.init(typeof runtimeWasm === 'string'
    ? { locateFile: () => runtimeWasm }
    : { wasmBinary: runtimeWasm });
  const language = await runtime.Language.load(grammarWasm);
  const parser = new runtime();
  parser.setLanguage(language);
  return {
    parse(text) {
      const tree = parser.parse(text);
      try {
        return collectRustSyntaxSpans(tree.rootNode);
      } finally {
        tree.delete();
      }
    },
  };
}

function failureMessage(cause: Error | string): string {
  return `${FAILURE_PREFIX}: ${cause instanceof Error ? cause.message : cause}`;
}

function plainReading(input: PreviewHighlightInput): SourceHighlightReading {
  return { path: input.path, partial: false, spans: [] };
}

function unavailableReading(input: PreviewHighlightInput, notice: string): SourceHighlightReading {
  return { path: input.path, partial: true, spans: [], notice };
}

function inWindow(span: SyntaxSpan, input: PreviewHighlightInput, textStartLine: number): boolean {
  const first = input.startLine - textStartLine;
  const last = first + input.lineCount;
  return span.range.end.row >= first && span.range.start.row <= last;
}

// Every request parses the whole text, so more rows cost little and save later requests.
const HIGHLIGHT_MARGIN_ROWS = 500;

export function createWebRustHighlighter(
  options: WebRustHighlighterOptions = {},
): SourceHighlighter & PreviewHighlighter {
  let parser: Promise<RustParser> | undefined;
  const ensureParser = (): Promise<RustParser> => {
    parser ??= loadRustParser(options.assets ?? defaultAssets());
    return parser;
  };

  async function read(input: SourceHighlightInput | PreviewHighlightInput): Promise<SourceHighlightReading> {
    if (!input.path.endsWith(RUST_EXTENSION)) {
      return plainReading(input);
    }
    try {
      const textStartLine = ('textStartLine' in input ? input.textStartLine : undefined) ?? FIRST_LINE;
      const spans = (await ensureParser()).parse(input.text)
        .filter((span) => inWindow(span, input, textStartLine));
      return {
        path: input.path,
        partial: false,
        spans: syntaxSpansToSourceHighlights(spans, textStartLine),
        projection: 'projection' in input ? input.projection : undefined,
      };
    } catch (cause) {
      // A failed load is kept: the page stays plain text and never retries per keystroke.
      return unavailableReading(input, failureMessage(cause instanceof Error ? cause : String(cause)));
    }
  }

  return { marginRows: HIGHLIGHT_MARGIN_ROWS, highlight: read, highlightPreview: read };
}
