import { createWebFileSystem } from '../../dist/adapters/web/web-filesystem.js';
import { createWebEchoHost } from './web-echo-host.ts';
import { withEchoReceiptLog } from '../../dist/adapters/echo-receipt-log-host.js';
import { createWebWorkspaceDependencies } from '../../dist/web/web-workspace-deps.js';
import { createJimBrowserRuntime } from '../../dist/web/jim-browser-runtime.js';
import { WorkspaceMessageTypes } from '../../dist/app/workspace/msg.js';

export const SOURCE_PATH = '/workspace/welcome.rs';
export const SOURCE_TEXT = 'fn main() {}\n';
const TICK_MESSAGE_TYPES = new Set([WorkspaceMessageTypes.TimeTick, WorkspaceMessageTypes.NotificationTick]);

/** A runtime on the browser dependencies; `echo: true` puts a receipt-logged host behind it. */
export function jimRuntime({ echo = false, linkOpener, text = SOURCE_TEXT, readOnly = false } = {}) {
  const fsBundle = createWebFileSystem({ [SOURCE_PATH]: { content: text, readOnly } });
  const logged = echo ? withEchoReceiptLog(createWebEchoHost()) : undefined;
  const deps = createWebWorkspaceDependencies({
    fsBundle,
    initialColumns: 120,
    initialRows: 30,
    initialWorkingDirectory: '/workspace',
    echoAuthority: logged ?? withEchoReceiptLog(createWebEchoHost()),
    ...(linkOpener === undefined ? {} : { linkOpener }),
  });
  const runtimeDeps = echo ? deps : { ...deps, receiptLog: undefined };
  return { runtime: createJimBrowserRuntime(runtimeDeps, { fsBundle, initialFile: SOURCE_PATH }), logged };
}

/** Runs commands the way the browser driver does until none is left. */
export async function settle(runtime, [model, cmds]) {
  let current = model;
  const pending = [...cmds];
  const capabilities = { onPulse: () => ({ dispose() {} }), sleep: async () => {} };
  for (let budget = 0; pending.length > 0 && budget < 64; budget += 1) {
    const cmd = pending.shift();
    const dispatched = [];
    const out = await Promise.race([
      Promise.resolve(cmd((msg) => dispatched.push(msg), capabilities)),
      new Promise((resolve) => setTimeout(() => resolve(undefined), 50)),
    ]);
    if (out && typeof out === 'object' && 'type' in out) dispatched.push(out);
    for (const msg of dispatched) {
      if (TICK_MESSAGE_TYPES.has(msg.type)) continue;
      const [next, nextCmds] = runtime.update(msg, current);
      current = next;
      pending.push(...nextCmds);
    }
  }
  return current;
}

export async function press(runtime, model, key) {
  return settle(runtime, runtime.update({ type: 'key', key, ctrl: false, alt: false, shift: false }, model));
}

export async function pressAll(runtime, model, keys) {
  let current = model;
  for (const key of keys) current = await press(runtime, current, key);
  return current;
}

/** Types `:name` and Enter, then settles every async result. */
export async function runCommand(runtime, model, name) {
  return pressAll(runtime, model, [':', ...name.split(''), 'enter']);
}

export async function startedModel(runtime) {
  return settle(runtime, runtime.init());
}

export function screenText(surface) {
  const rows = [];
  for (let y = 0; y < surface.height; y += 1) {
    let row = '';
    for (let x = 0; x < surface.width; x += 1) row += surface.get(x, y).char;
    rows.push(row);
  }
  return rows;
}
