import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { jimRuntime, pressAll, runCommand, screenText, startedModel } from './support/jim-runtime-driver.mjs';

const GLYPH = 'Z';
const PANEL_WIDTH = 74;
const TEXT = `${Array.from({ length: 12 }, () => GLYPH.repeat(100)).join('\n')}\n`;

describe('the inline panel owns its rows (#637)', () => {
  for (const command of ['about', 'receipts']) {
    it(`draws no document glyph inside :${command}'s rectangle or beside it on its rows`, async () => {
      const { runtime } = jimRuntime({ echo: true, text: TEXT });
      let model = await startedModel(runtime);
      model = await pressAll(runtime, model, ['l', 'l', 'l', 'l', 'l']);
      const before = screenText(runtime.view(model));
      const textOrigin = before.find((row) => row.includes(GLYPH)).indexOf(GLYPH);
      model = await runCommand(runtime, model, command);
      const rows = screenText(runtime.view(model));
      const titleRow = rows.findIndex((row) => /i (About Jim|Receipts)/.test(row));
      assert.ok(titleRow > 0, 'the panel is drawn');
      const ruleX = rows[titleRow].search(/i (About Jim|Receipts)/) - 2;
      assert.ok(ruleX >= textOrigin);
      let panelRows = 0;
      for (let y = titleRow; y < rows.length && rows[y][ruleX] !== GLYPH && rows[y][ruleX] !== ' '; y += 1) {
        const band = rows[y].slice(textOrigin, ruleX + PANEL_WIDTH + 1);
        assert.equal(band.includes(GLYPH), false, `row ${y}: ${JSON.stringify(band)}`);
        panelRows += 1;
      }
      assert.ok(panelRows >= 2, 'the panel has a title and a body');
    });
  }
});
