import { isWorkspaceForceQuitKey } from '../app/workspace/workspace-key.js';
import { createBrowserChanges, type BrowserChangeHandler } from './browser-changes.js';
import type { Surface } from '@flyingrobots/bijou';
import { QUIT, type Cmd, type KeyMsg } from '@flyingrobots/bijou-tui';
import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { createJimBrowserRuntime } from './jim-browser-runtime.js';
import { CELL_W, CELL_H } from './canvas-presenter.js';
import { createBrowserPresenter } from './bijou-presenter.js';
import { createBrowserRefresh, type BrowserRefreshFile, type RefreshDependencies } from './browser-refresh.js';
import { bindBrowserInput } from './bijou-input.js';
import { createWebFileSystem, type WebFileSystemOptions } from '../adapters/web/web-filesystem.js';
import { createWebWorkspaceDependencies, requireEchoSession } from './web-workspace-deps.js';
import type { EchoReceiptLoggedHost } from '../adapters/echo-receipt-log-host.js';
import type { PlatformLinkOpenerPort } from '../ports/platform-link-opener.js';

type WorkspaceRuntimeMsg = Parameters<ReturnType<typeof createWorkspaceRuntime>['update']>[0];
type WebCmdCapabilities = Parameters<Cmd<WorkspaceRuntimeMsg>>[1];

export interface MountJimBrowserOptions {
  readonly files: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>;
  readonly initialFile?: string;
  readonly workingDirectory?: string;
  readonly onSave?: WebFileSystemOptions['onSave'];
  readonly onChange?: BrowserChangeHandler;
  readonly echoAuthority: EchoReceiptLoggedHost;
  /** Defaults to opening a new tab with `window.open`. */
  readonly linkOpener?: PlatformLinkOpenerPort;
}

const browserLinkOpener: PlatformLinkOpenerPort = {
  open: (url) => {
    window.open(url, '_blank', 'noopener,noreferrer');
  },
};

export interface JimBrowserHandle {
  readonly refreshFile: BrowserRefreshFile;
  paint(): void;
  stop(): void;
}

function createPulseController(isStopped: () => boolean) {
  const listeners = new Set<(dt: number) => void>();
  let rafId = 0;
  let lastFrameMs = performance.now();

  const step = (now: number) => {
    if (isStopped()) return;
    const dt = Math.min(0.1, Math.max(0, (now - lastFrameMs) / 1000));
    lastFrameMs = now;
    for (const listener of listeners) listener(dt);
    rafId = listeners.size > 0 ? window.requestAnimationFrame(step) : 0;
  };

  const capabilities: WebCmdCapabilities = {
    onPulse(cb) {
      listeners.add(cb);
      if (!rafId && !isStopped()) {
        lastFrameMs = performance.now();
        rafId = window.requestAnimationFrame(step);
      }
      return { dispose: () => listeners.delete(cb) };
    },
    sleep: (ms) => new Promise((resolve) => window.setTimeout(resolve, ms)),
  };

  return {
    capabilities,
    dispose() {
      listeners.clear();
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    },
  };
}

function createCanvasElement(container: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  canvas.tabIndex = 0;
  // Jim draws its own focus edge; the browser's outline would box the canvas.
  canvas.style.outline = 'none';
  container.replaceChildren(canvas);
  return canvas;
}

function isSurfaceView(view: ReturnType<ReturnType<typeof createWorkspaceRuntime>['view']>): view is Surface {
  return typeof view === 'object' && view !== null && 'width' in view && 'height' in view && 'get' in view;
}

function runCommands(
  commands: readonly Cmd<WorkspaceRuntimeMsg>[],
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  capabilities: WebCmdCapabilities,
  onQuit: () => void,
) {
  for (const cmd of commands) {
    const result = cmd(dispatch, capabilities);
    if (result === QUIT) return onQuit();
    void Promise.resolve(result).then((out) => {
      if (out === QUIT) return onQuit();
      if (typeof out === 'object' && out !== null && 'type' in out) dispatch(out);
    });
  }
}

function createRuntimeDisplay(
  runtime: ReturnType<typeof createWorkspaceRuntime>,
  canvas: HTMLCanvasElement,
  current: () => ReturnType<typeof runtime.init>[0],
) {
  const presenter = createBrowserPresenter(canvas);
  let stopped = false;
  const pulse = createPulseController(() => stopped);
  return {
    stopped: () => stopped,
    capabilities: pulse.capabilities,
    paint() {
      if (stopped) return;
      const view = runtime.view(current());
      if (isSurfaceView(view)) presenter.paint(view);
    },
    stop() {
      if (stopped) return;
      stopped = true;
      presenter.dispose();
      pulse.dispose();
    },
  };
}

function createRuntimeDriver(
  runtime: ReturnType<typeof createWorkspaceRuntime>,
  canvas: HTMLCanvasElement,
  sources: RefreshDependencies,
  onQuit: () => void,
  onChange?: BrowserChangeHandler,
) {
  let [model, cmds] = runtime.init();
  const current = () => model;
  const { paint, stopped, capabilities, stop } = createRuntimeDisplay(runtime, canvas, current);
  const apply = ([next, commands]: ReturnType<typeof runtime.update>) => {
    if (stopped()) return;
    const changed = next !== model;
    model = next;
    if (changed) paint();
    runCommands(commands, dispatch, capabilities, onQuit);
  };
  const refresh = createBrowserRefresh(sources, { current, stopped, apply });
  const changes = onChange && createBrowserChanges(onChange, () => model.textAuthority, sendKey);
  const input = changes?.input ?? sendKey;
  function dispatch(msg: WorkspaceRuntimeMsg): void {
    if (stopped() || refresh.defer(() => dispatch(msg))) return;
    const before = model.textAuthority;
    apply(runtime.update(msg, model));
    changes?.settle(msg, before);
  }
  // A callback can start an import while queued keys drain. Replay through the admission queue.
  function sendKey(key: KeyMsg): void {
    if (stopped()) return;
    if (isWorkspaceForceQuitKey(key)) return apply(runtime.update(key, model));
    if (!refresh.defer(() => input(key))) dispatch(key);
  }
  return {
    start() {
      paint();
      runCommands(cmds, dispatch, capabilities, onQuit);
    },
    stopped, paint, dispatch, input, refreshFile: refresh.refreshFile,
    stop() { changes?.stop(); stop(); },
  };
}

// Layout size, not the transformed bounding rectangle: a scaled or rotated
// container keeps the grid its layout box can hold.
function gridSize(container: HTMLElement): { columns: number; rows: number } {
  return {
    columns: Math.max(40, Math.floor((container.clientWidth || 640) / CELL_W)),
    rows: Math.max(16, Math.floor((container.clientHeight || 440) / CELL_H)),
  };
}

function observeGrid(
  container: HTMLElement,
  initial: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  repaint: () => void,
): ResizeObserver | undefined {
  if (typeof ResizeObserver === 'undefined') return undefined;
  // `initial` is shared by both watchers and updated in place, so neither compares against a stale grid.
  const last = initial;
  const observer = new ResizeObserver(() => {
    const next = gridSize(container);
    if (next.columns === last.columns && next.rows === last.rows) {
      repaint();
      return;
    }
    last.columns = next.columns;
    last.rows = next.rows;
    dispatch({ type: 'resize', columns: next.columns, rows: next.rows });
  });
  observer.observe(container);
  return observer;
}

// A zoom or a move to another display changes the device-pixel ratio without resizing the box.
function observeDpr(
  container: HTMLElement,
  initial: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  repaint: () => void,
): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  // `initial` is shared by both watchers and updated in place, so neither compares against a stale grid.
  const last = initial;
  let query: MediaQueryList | undefined;
  const onChange = () => {
    if (!query) return;
    query.removeEventListener('change', onChange);
    const next = gridSize(container);
    if (next.columns !== last.columns || next.rows !== last.rows) {
      last.columns = next.columns;
      last.rows = next.rows;
      dispatch({ type: 'resize', columns: next.columns, rows: next.rows });
    } else {
      repaint();
    }
    watch();
  };
  const watch = () => {
    query = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
    query.addEventListener('change', onChange);
  };
  watch();
  return () => {
    query?.removeEventListener('change', onChange);
    query = undefined;
  };
}

function watchLayout(
  container: HTMLElement,
  grid: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  repaint: () => void,
): () => void {
  const observer = observeGrid(container, grid, dispatch, repaint);
  const stopDprWatch = observeDpr(container, grid, dispatch, repaint);
  return () => {
    observer?.disconnect();
    stopDprWatch();
  };
}

export function mountJimBrowser(container: HTMLElement, options: MountJimBrowserOptions): JimBrowserHandle {
  const echoAuthority = requireEchoSession(options.echoAuthority);
  const fsBundle = createWebFileSystem(options.files, { onSave: options.onSave, echoHost: echoAuthority.host });
  const canvas = createCanvasElement(container);
  const grid = gridSize(container);
  const deps = createWebWorkspaceDependencies({
    fsBundle,
    initialColumns: grid.columns,
    initialRows: grid.rows,
    initialWorkingDirectory: options.workingDirectory ?? '/workspace',
    echoAuthority,
    requireCompleteReadings: options.onChange !== undefined,
    linkOpener: options.linkOpener ?? browserLinkOpener,
  });
  const runtime = createJimBrowserRuntime(deps, { fsBundle, initialFile: options.initialFile });
  const driver = createRuntimeDriver(runtime, canvas, { deps, fsBundle }, stop, options.onChange);
  const stopInput = bindBrowserInput(container, canvas, driver.input);
  const stopWatching = watchLayout(container, grid, driver.dispatch, driver.paint);
  function stop() {
    if (driver.stopped()) return;
    driver.stop();
    stopWatching();
    stopInput();
  }
  driver.start();
  return { paint: driver.paint, refreshFile: driver.refreshFile, stop };
}
