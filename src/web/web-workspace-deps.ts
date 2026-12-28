import { LeaderKey } from '../domain/leader-key.js';
import { FILEPATH_STYLE, type FilepathStyle } from '../ports/filepath-style.js';
import { FOOTER_LAYOUT, type FooterLayout, type FooterPreferencesPort } from '../ports/footer-preferences.js';
import { GRAFT_DIAGNOSTIC_STATUS, type GraftDiagnosticsPort } from '../ports/graft-diagnostics.js';
import {
  GraftProjectionPostures,
  GraftProjectionSlotStates,
  GraftProjectionSources,
  type GraftSessionPort,
} from '../ports/graft-session.js';
import type { PreviewHighlighter, SourceHighlighter } from '../ports/source-highlighter.js';
import { createWorkspaceProductionTextSession } from '../adapters/workspace-production-text-session.js';
import {
  createStartupFileDrawerAnimationCmd,
  createWorkspaceDrawerAnimationCmd,
  createWorkspaceNotificationTickCmd,
  createWorkspaceTimeTickCmd,
} from '../adapters/workspace-animation-commands.js';
import { BijouI18nAdapter } from '../adapters/bijou-i18n-adapter.js';
import { resolveInitialJeditTheme } from '../ui/jedit-themes.js';
import type { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { createWebRustHighlighter, type WebRustHighlighterAssets } from '../adapters/web/web-rust-highlighter.js';
import type { WebFileSystemBundle } from '../adapters/web/web-filesystem.js';
import type { EchoReceiptLoggedHost } from '../adapters/echo-receipt-log-host.js';
import type { PlatformLinkOpenerPort } from '../ports/platform-link-opener.js';

export type WebWorkspaceRuntimeDependencies = Parameters<typeof createWorkspaceRuntime>[0];

export interface WebWorkspaceDependenciesOptions {
  readonly fsBundle: WebFileSystemBundle;
  readonly initialColumns: number;
  readonly initialRows: number;
  readonly initialWorkingDirectory: string;
  readonly echoAuthority: EchoReceiptLoggedHost;
  readonly requireCompleteReadings?: boolean;
  readonly linkOpener?: PlatformLinkOpenerPort;
  /** Where the Rust parser's WebAssembly lives. Defaults to `./wasm/` beside the page. */
  readonly highlighterAssets?: WebRustHighlighterAssets;
}

function createWebFooterPreferences(): FooterPreferencesPort {
  let layout: FooterLayout = FOOTER_LAYOUT.Focused;
  let filepathStyle: FilepathStyle = FILEPATH_STYLE.GitRoot;
  return {
    loadLayout: () => layout,
    saveLayout: (next) => {
      layout = next;
      return { ok: true };
    },
    loadFilepaths: () => filepathStyle,
    saveFilepaths: (next) => {
      filepathStyle = next;
      return { ok: true };
    },
  };
}

function createWebGraftAdapters(): {
  readonly graftDiagnostics: GraftDiagnosticsPort;
  readonly graftSession: GraftSessionPort;
} {
  return {
    graftDiagnostics: {
      loadDiagnostics: async () => ({
        title: 'Web Runtime',
        summary: 'Running in browser via @flyingrobots/bijou-web',
        rows: [{ label: 'Echo Host', value: 'in-memory TS', status: GRAFT_DIAGNOSTIC_STATUS.Ok }],
      }),
      failedDiagnostics: (req) => ({ title: 'Web Runtime', summary: req.message, rows: [] }),
    },
    graftSession: {
      loadGraftInfo: async (req) => ({
        path: req.filePath,
        relativePath: req.filePath,
        dirty: req.dirty,
        projectionSource: GraftProjectionSources.LiveBuffer,
        projectionPosture: GraftProjectionPostures.Current,
        outlineItems: [],
        changeLines: [],
        edictCoreProjection: { state: GraftProjectionSlotStates.NotRequested, summaryLines: [] },
        echoTargetIrProjection: { state: GraftProjectionSlotStates.NotRequested, summaryLines: [] },
      }),
      failedGraftInfo: (req) => ({
        path: req.filePath,
        relativePath: req.filePath,
        dirty: req.dirty,
        projectionSource: GraftProjectionSources.Unavailable,
        projectionPosture: GraftProjectionPostures.Unavailable,
        outlineItems: [],
        changeLines: [],
        error: req.message,
      }),
      closeConnection: async () => {},
    },
  };
}

function createWebProfiler(nowMs: () => number): WebWorkspaceRuntimeDependencies['profiler'] {
  return {
    nowMs,
    memoryUsage: () => ({
      rssBytes: 0,
      heapUsedBytes: 0,
      heapTotalBytes: 0,
      externalBytes: 0,
      arrayBuffersBytes: 0,
    }),
    beginTrace: async () => ({
      filePath: 'web-memory',
      append: async () => {},
      close: async () => {},
    }),
    appendTraceFrame: async () => {},
    endTrace: async () => {},
  };
}

function buildInitialWebModel(
  options: WebWorkspaceDependenciesOptions,
  footerPreferences: FooterPreferencesPort,
  nowMs: () => number,
): WebWorkspaceRuntimeDependencies['initialModel'] {
  return {
    gitRoot: options.initialWorkingDirectory,
    entries: options.fsBundle.fileSystem.loadEntries(options.initialWorkingDirectory),
    searchRoot: options.initialWorkingDirectory,
    jeditTheme: resolveInitialJeditTheme(undefined),
    i18n: new BijouI18nAdapter(),
    nowMs: nowMs(),
    footerLayout: footerPreferences.loadLayout(),
    filepathStyle: footerPreferences.loadFilepaths(),
  };
}

function createWebJimSettings() {
  let leaderKey = LeaderKey.Default;
  return {
    load: () => ({ leaderKey }),
    saveLeader: (next: typeof leaderKey) => {
      leaderKey = next;
      return undefined;
    },
  };
}

const SESSION_REQUIRED = 'Echo session required for browser editing.';

export function requireEchoSession(session: EchoReceiptLoggedHost): EchoReceiptLoggedHost {
  const host = session?.host;
  const operations = [
    host?.openBuffer, host?.observeWindow, host?.replaceRange, host?.declareCheckpoint, session?.receiptLog?.entries,
  ];
  if (operations.some((operation) => typeof operation !== 'function')) throw new TypeError(SESSION_REQUIRED);
  return session;
}

type BrowserTextSession = WebWorkspaceRuntimeDependencies['productionTextSession'];

function withCompleteReadings(session: BrowserTextSession): BrowserTextSession {
  return {
    ...session,
    observeWindow(request) {
      // Echo supplies the byte range at this exact head, including after a retry.
      const { startByte, endByte } = request.byteRange;
      const maxBytes = Math.max(request.aperture.maxBytes, endByte.value - startByte.value);
      return session.observeWindow({ ...request, aperture: { ...request.aperture, maxBytes } });
    },
  };
}

export function createWebWorkspaceDependencies(
  options: WebWorkspaceDependenciesOptions,
): WebWorkspaceRuntimeDependencies {
  const { host, receiptLog } = requireEchoSession(options.echoAuthority);
  const session = createWorkspaceProductionTextSession(host);
  const nowMs = () => Date.now();
  const footerPreferences = createWebFooterPreferences();
  const { graftDiagnostics, graftSession } = createWebGraftAdapters();
  const highlighter: SourceHighlighter & PreviewHighlighter = createWebRustHighlighter(
    options.highlighterAssets === undefined ? {} : { assets: options.highlighterAssets },
  );
  return {
    footerPreferences,
    jimSettings: createWebJimSettings(),
    filePreviewSource: options.fsBundle.filePreviewSource,
    initialColumns: options.initialColumns,
    initialRows: options.initialRows,
    initialWorkingDirectory: options.initialWorkingDirectory,
    fileSystem: options.fsBundle.fileSystem,
    editorFile: options.fsBundle.editorFile,
    graftDiagnostics,
    productionTextSession: options.requireCompleteReadings ? withCompleteReadings(session) : session,
    receiptLog,
    ...(options.linkOpener === undefined ? {} : { linkOpener: options.linkOpener }),
    graftSession,
    sourceHighlighter: highlighter,
    previewHighlighter: highlighter,
    profiler: createWebProfiler(nowMs),
    profileOnStartup: false,
    initialModel: buildInitialWebModel(options, footerPreferences, nowMs),
    nowMs,
    createTimeTickCmd: createWorkspaceTimeTickCmd,
    createNotificationTickCmd: createWorkspaceNotificationTickCmd,
    createDrawerAnimationCmd: createWorkspaceDrawerAnimationCmd,
    createStartupFileDrawerAnimationCmd,
  };
}
