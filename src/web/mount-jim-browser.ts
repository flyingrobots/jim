import { type Surface } from '@flyingrobots/bijou';
import { type Cmd, type KeyMsg } from '@flyingrobots/bijou-tui';
import { createWorkspaceRuntime } from '../app/workspace/runtime.js';
import { createJimBrowserRuntime } from './jim-browser-runtime.js';

type WorkspaceRuntimeMsg = Parameters<ReturnType<typeof createWorkspaceRuntime>['update']>[0];

type WebCmdCapabilities = Parameters<Cmd<WorkspaceRuntimeMsg>>[1];
import { fitGrid, measureCellMetrics, renderSurfaceToCanvas } from './canvas-presenter.js';
import { createWebFileSystem, type WebFileSystemOptions } from '../adapters/web/web-filesystem.js';
import { createWebWorkspaceDependencies, requireEchoSession } from './web-workspace-deps.js';
import type { EchoReceiptLoggedHost } from '../adapters/echo-receipt-log-host.js';
import type { PlatformLinkOpenerPort } from '../ports/platform-link-opener.js';

export interface MountJimBrowserOptions {
  readonly files: Readonly<Record<string, { readonly content: string; readonly readOnly?: boolean }>>;
  readonly initialFile?: string;
  readonly workingDirectory?: string;
  readonly onSave?: WebFileSystemOptions['onSave'];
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
  paint(): void;
  stop(): void;
}

const KEY_MAP: Readonly<Record<string, string>> = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Enter: 'enter',
  Escape: 'escape',
  Backspace: 'backspace',
  Delete: 'delete',
  Tab: 'tab',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
};

function mapDomKey(event: KeyboardEvent): KeyMsg {
  const mapped = KEY_MAP[event.key];
  const key = mapped ?? (event.key.length === 1 ? event.key : event.key.toLowerCase());
  return { type: 'key', key, ctrl: event.ctrlKey, alt: event.altKey, shift: event.shiftKey };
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

function createRuntimeDriver(
  runtime: ReturnType<typeof createWorkspaceRuntime>,
  canvas: HTMLCanvasElement,
) {
  let [model, cmds] = runtime.init();
  let stopped = false;
  const pulse = createPulseController(() => stopped);
  const paint = () => {
    if (stopped) return;
    const view = runtime.view(model);
    if (isSurfaceView(view)) renderSurfaceToCanvas(view, canvas);
  };
  const dispatch = (msg: WorkspaceRuntimeMsg) => {
    if (stopped) return;
    const [nextModel, nextCmds] = runtime.update(msg, model);
    const changed = nextModel !== model;
    model = nextModel;
    if (changed) paint();
    runCmds(nextCmds);
  };
  const runCmds = (cmdList: readonly Cmd<WorkspaceRuntimeMsg>[]) => {
    for (const cmd of cmdList) {
      void Promise.resolve(cmd(dispatch, pulse.capabilities)).then((out) => {
        if (typeof out === 'object' && out !== null && 'type' in out) dispatch(out);
      });
    }
  };
  paint();
  runCmds(cmds);
  return {
    paint,
    dispatch,
    stop() {
      stopped = true;
      pulse.dispose();
    },
  };
}

// Layout size, not the transformed bounding rectangle: a scaled or rotated
// container keeps the grid its layout box can hold.
function gridSize(container: HTMLElement, canvas: HTMLCanvasElement): { columns: number; rows: number } {
  const metrics = measureCellMetrics(canvas.getContext('2d'), window.devicePixelRatio || 1);
  const fit = fitGrid(container.clientWidth || 640, container.clientHeight || 440, metrics);
  return { columns: Math.max(40, fit.columns), rows: Math.max(16, fit.rows) };
}

function observeGrid(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  initial: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  repaint: () => void,
): ResizeObserver | undefined {
  if (typeof ResizeObserver === 'undefined') return undefined;
  // `initial` is shared by both watchers and updated in place, so neither compares against a stale grid.
  const last = initial;
  const observer = new ResizeObserver(() => {
    const next = gridSize(container, canvas);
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
  canvas: HTMLCanvasElement,
  initial: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  repaint: () => void,
): () => void {
  if (typeof window.matchMedia !== 'function') return () => {};
  // `initial` is shared by both watchers and updated in place, so neither compares against a stale grid.
  const last = initial;
  let query: MediaQueryList | undefined;
  const onChange = () => {
    query?.removeEventListener('change', onChange);
    const next = gridSize(container, canvas);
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
  return () => query?.removeEventListener('change', onChange);
}

function watchLayout(
  container: HTMLElement,
  canvas: HTMLCanvasElement,
  grid: { columns: number; rows: number },
  dispatch: (msg: WorkspaceRuntimeMsg) => void,
  repaint: () => void,
): () => void {
  const observer = observeGrid(container, canvas, grid, dispatch, repaint);
  const stopDprWatch = observeDpr(container, canvas, grid, dispatch, repaint);
  return () => {
    observer?.disconnect();
    stopDprWatch();
  };
}

export function mountJimBrowser(container: HTMLElement, options: MountJimBrowserOptions): JimBrowserHandle {
  const echoAuthority = requireEchoSession(options.echoAuthority);
  const fsBundle = createWebFileSystem(options.files, { onSave: options.onSave });
  const canvas = createCanvasElement(container);
  const grid = gridSize(container, canvas);
  const deps = createWebWorkspaceDependencies({
    fsBundle,
    initialColumns: grid.columns,
    initialRows: grid.rows,
    initialWorkingDirectory: options.workingDirectory ?? '/workspace',
    echoAuthority,
    linkOpener: options.linkOpener ?? browserLinkOpener,
  });
  const driver = createRuntimeDriver(createJimBrowserRuntime(deps, { fsBundle, initialFile: options.initialFile }), canvas);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.metaKey) return;
    event.preventDefault();
    driver.dispatch(mapDomKey(event));
  };
  canvas.addEventListener('keydown', onKeyDown);
  const stopWatching = watchLayout(container, canvas, grid, driver.dispatch, driver.paint);
  return {
    paint: driver.paint,
    stop() {
      driver.stop();
      stopWatching();
      canvas.removeEventListener('keydown', onKeyDown);
    },
  };
}
