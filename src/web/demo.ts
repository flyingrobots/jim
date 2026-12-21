import { withEchoReceiptLog, type EchoReceiptLoggedHost } from '../adapters/echo-receipt-log-host.js';
import { createEchoWasmHost } from '../adapters/web/echo-wasm-host.js';
import type { EchoEditApi } from '../ports/echo-edit-api.js';
import { mountJimBrowser } from './mount-jim-browser.js';

const DEMO_FILE = '/workspace/welcome.rs';
const DEMO_ASSET = './welcome.rs';
const LOAD_FAILED = 'Could not load welcome.rs.';
const ECHO_GLUE = './echo/warp_wasm.js';
const ECHO_WASM = './echo/warp_wasm_bg.wasm';

interface EchoModule extends EchoEditApi {
  default(input: { module_or_path: string }): Promise<void>;
}

/**
 * Echo's WebAssembly edit host behind a receipt log; undefined when the module
 * cannot load, so the page stays Jim's labelled local preview.
 */
async function loadEcho(): Promise<EchoReceiptLoggedHost | undefined> {
  try {
    const module: EchoModule = await import(new URL(ECHO_GLUE, import.meta.url).href);
    await module.default({ module_or_path: new URL(ECHO_WASM, import.meta.url).href });
    return withEchoReceiptLog(createEchoWasmHost(module));
  } catch {
    return undefined;
  }
}

/** The page only hosts Jim's canvas: no chrome, status or links of its own. */
async function start(): Promise<void> {
  const editor = document.getElementById('editor');
  if (!editor) return;
  const response = await fetch(DEMO_ASSET);
  if (!response.ok) {
    editor.textContent = LOAD_FAILED;
    return;
  }
  const source = await response.text();
  const echoAuthority = await loadEcho();
  const handle = mountJimBrowser(editor, {
    files: { [DEMO_FILE]: { content: source } },
    initialFile: DEMO_FILE,
    workingDirectory: '/workspace',
    ...(echoAuthority === undefined ? {} : { echoAuthority }),
  });
  editor.querySelector('canvas')?.focus();
  window.addEventListener('pagehide', () => handle.stop());
}

void start();
