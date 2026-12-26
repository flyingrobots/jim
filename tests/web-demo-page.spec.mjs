import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const PAGE = readFileSync(new URL('../web-demo/index.html', import.meta.url), 'utf8');
const ENTRY = readFileSync(new URL('../src/web/demo.ts', import.meta.url), 'utf8');

describe('the Pages site is only Jim\'s canvas (#637)', () => {
  it('has no page chrome: no header, footer, nav, link or text of its own', () => {
    for (const tag of ['header', 'footer', 'nav', 'a', 'button', 'span', 'p', 'h1']) {
      assert.equal(new RegExp(`<${tag}[\\s>]`, 'i').test(PAGE), false, `<${tag}> in the page`);
    }
    const body = PAGE.slice(PAGE.indexOf('<body>'), PAGE.indexOf('</body>'));
    assert.match(body, /<div id="editor"[^>]*><\/div>/);
    assert.equal(/>[^<\s][^<]*</.test(body.replace(/<script[^]*?<\/script>/, '')), false, 'no text in the body');
  });

  it('draws no frame around the canvas', () => {
    assert.equal(/\boutline\s*:\s*(?!none)/.test(PAGE), false);
    assert.equal(/\bborder\s*:/.test(PAGE), false);
  });

  it('wires nothing from the page into Jim: no status, tutorial or link handling', () => {
    assert.equal(/onStatus|createTutorial|getElementById\('st-|window\.open/.test(ENTRY), false);
  });

  it('passes the Echo wasm host through echoAuthority, behind the receipt log, and keeps no text', () => {
    assert.match(ENTRY, /withEchoReceiptLog\(createEchoWasmHost\(/);
    assert.match(ENTRY, /echoAuthority/);
    assert.equal(/onChange|onBufferChanged|textHost|inspector/.test(ENTRY), false);
  });
});
