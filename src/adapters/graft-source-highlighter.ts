import { spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import { syntaxSpansToSourceHighlights } from './syntax-class-roles.js';
import {
  type SourceHighlightReading,
  type SourceHighlighter,
  type PreviewHighlighter, type PreviewHighlightInput,
  type SourceHighlightInput,
} from '../ports/source-highlighter.js';
export {
  createGraftDiagnosticsPort,
  createGraftDiagnosticsProcessRunner,
} from './graft-diagnostics-adapter.js';
export type {
  GraftAsyncProcessRunner,
  GraftDiagnosticsOptions,
  GraftDiagnosticsRuntime,
  LoadGraftDiagnosticsRuntime,
} from './graft-diagnostics-adapter.js';

// Graft parses the whole text for any request, so more rows cost little and save later requests.
const HIGHLIGHT_MARGIN_ROWS = 500;
const EDITOR_HEAD_BASIS_KIND = 'editor_head';
const COLORFUL_CLI_COMMAND = 'colorful';
const PROCESS_RUNNER_ENCODING = 'utf8';
const PROCESS_RUNNER_EMPTY_OUTPUT = '';
const VIEWPORT_START_COLUMN = 0;
const FIRST_PROJECTED_LINE = 0;
const VIEWPORT_END_COLUMN = 0;
const DIAGNOSTICS_NOTICE_PROJECTION_FAILED_PREFIX = 'Graft projection failed';

interface GraftPoint {
  readonly row: number;
  readonly column: number;
}

interface GraftRange {
  readonly start: GraftPoint;
  readonly end: GraftPoint;
}

interface GraftSyntaxSpan {
  readonly className: string;
  readonly range: GraftRange;
}

interface GraftProjectionBundle {
  readonly syntax: {
    readonly partial?: boolean;
    readonly spans: readonly GraftSyntaxSpan[];
    readonly reason?: string;
  };
}

interface GraftProjectionOptions {
  readonly basis?: {
    readonly kind: typeof EDITOR_HEAD_BASIS_KIND;
    readonly headId: string;
    readonly tick: number;
  };
  readonly viewport: {
    readonly start: GraftPoint;
    readonly end: GraftPoint;
  };
}

export interface GraftProcessRunRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly stdin?: string;
  readonly timeoutMs?: number;
  readonly maxBufferBytes?: number;
}

export interface GraftProcessRunResult {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error;
}

export interface GraftProcessRunner {
  run(request: GraftProcessRunRequest): GraftProcessRunResult;
}

export interface GraftSourceHighlighterRuntime {
  ensureParserReady(): Promise<void>;
  createProjectionBundle(path: string, content: string, options: GraftProjectionOptions): GraftProjectionBundle;
}

export type LoadGraftSourceHighlighterRuntime = () => Promise<GraftSourceHighlighterRuntime>;

export interface GraftSourceHighlighterOptions {
  readonly loadRuntime?: LoadGraftSourceHighlighterRuntime;
}

let cachedRuntime: GraftSourceHighlighterRuntime | undefined;

export function createGraftSourceHighlighterProcessRunner(): GraftProcessRunner {
  return {
    run(request: GraftProcessRunRequest): GraftProcessRunResult {
      const options: SpawnSyncOptionsWithStringEncoding = {
        cwd: request.cwd,
        encoding: PROCESS_RUNNER_ENCODING,
        shell: false,
      };
      if (request.stdin != null) {
        options.input = request.stdin;
      }
      if (request.timeoutMs != null) {
        options.timeout = request.timeoutMs;
      }
      if (request.maxBufferBytes != null) {
        options.maxBuffer = request.maxBufferBytes;
      }

      const result = spawnSync(request.command, request.args, options);
      return {
        status: result.status,
        stdout: result.stdout ?? PROCESS_RUNNER_EMPTY_OUTPUT,
        stderr: result.stderr ?? PROCESS_RUNNER_EMPTY_OUTPUT,
        ...(result.error == null ? {} : { error: result.error }),
      };
    },
  };
}

export function createGraftSourceHighlighter(options: GraftSourceHighlighterOptions = {}): SourceHighlighter & PreviewHighlighter {
  const loadRuntime = options.loadRuntime ?? defaultRuntimeLoader();

  return {
    marginRows: HIGHLIGHT_MARGIN_ROWS,
    highlight: (input) => highlightInput(loadRuntime, input),
    highlightPreview: (input) => highlightInput(loadRuntime, input),
  };
}

async function highlightInput(
  loadRuntime: LoadGraftSourceHighlighterRuntime,
  input: SourceHighlightInput | PreviewHighlightInput,
): Promise<SourceHighlightReading> {
  const runtime = await loadRuntime();
  await runtime.ensureParserReady();
  const bundle = readProjectionBundle(runtime, input);
  const textStartLine = 'textStartLine' in input ? input.textStartLine : undefined;
  return {
    path: input.path, partial: bundle.partial,
    spans: graftSyntaxSpansToSourceHighlights(bundle.spans, textStartLine),
    projection: 'projection' in input ? input.projection : undefined,
    ...(bundle.reason == null ? {} : { notice: bundle.reason }),
  };
}

function readProjectionBundle(
  runtime: GraftSourceHighlighterRuntime,
  input: SourceHighlightInput | PreviewHighlightInput,
): {
  readonly partial: boolean;
  readonly spans: readonly GraftSyntaxSpan[];
  readonly reason?: string;
} {
  try {
    const textStartLine = ('textStartLine' in input ? input.textStartLine : undefined) ?? FIRST_PROJECTED_LINE;
    const bundle = runtime.createProjectionBundle(input.path, input.text, {
      ...projectionBasis(input),
      viewport: {
        start: { row: input.startLine - textStartLine, column: VIEWPORT_START_COLUMN },
        end: { row: input.startLine - textStartLine + input.lineCount, column: VIEWPORT_END_COLUMN },
      },
    });
    return {
      partial: bundle.syntax.partial === true,
      spans: bundle.syntax.spans,
      ...(bundle.syntax.reason == null ? {} : { reason: bundle.syntax.reason }),
    };
  } catch (cause) {
    return {
      partial: true,
      spans: [],
      reason: cause instanceof Error
        ? `${DIAGNOSTICS_NOTICE_PROJECTION_FAILED_PREFIX}: ${cause.message}`
        : `${DIAGNOSTICS_NOTICE_PROJECTION_FAILED_PREFIX}: ${String(cause)}`,
    };
  }
}

function projectionBasis(input: SourceHighlightInput | PreviewHighlightInput): Pick<GraftProjectionOptions, 'basis'> {
  return 'headId' in input ? { basis: { kind: EDITOR_HEAD_BASIS_KIND, headId: input.headId, tick: input.tick } } : {};
}

export const graftSyntaxSpansToSourceHighlights = syntaxSpansToSourceHighlights;

function defaultRuntimeLoader(): LoadGraftSourceHighlighterRuntime {
  return async () => {
    if (cachedRuntime != null) {
      return cachedRuntime;
    }

    const runtime = await import('@flyingrobots/graft');
    const processRunner = createGraftSourceHighlighterProcessRunner();
    const proseProjector = runtime.createColorfulCliProseProjector({
      processRunner,
      cwd: process.cwd(),
      command: COLORFUL_CLI_COMMAND,
    });
    cachedRuntime = {
      ensureParserReady: runtime.ensureParserReady,
      createProjectionBundle: (path, content, options) => runtime.createProjectionBundle(path, content, {
        ...options,
        proseProjector,
      }),
    };
    return cachedRuntime;
  };
}
