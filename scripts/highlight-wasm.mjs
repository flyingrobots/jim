// The pinned WebAssembly the browser's Rust highlighter loads. The manifest
// names each file and its SHA-256; nothing is copied into the site unless the
// installed package still matches.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export const HIGHLIGHT_WASM_MANIFEST = 'web-demo/highlight-wasm.json';

export function readHighlightWasmManifest(root) {
  return JSON.parse(readFileSync(resolve(root, HIGHLIGHT_WASM_MANIFEST), 'utf8')).files;
}

export function sha256Hex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Returns each manifest file with its bytes, or throws naming the first mismatch. */
export function loadPinnedHighlightWasm(root) {
  return readHighlightWasmManifest(root).map((entry) => {
    const bytes = readFileSync(resolve(root, entry.source));
    const actual = sha256Hex(bytes);
    if (actual !== entry.sha256) {
      throw new Error(`${entry.name} from ${entry.package} has sha256 ${actual}; the manifest pins ${entry.sha256}`);
    }
    return { name: entry.name, bytes };
  });
}
