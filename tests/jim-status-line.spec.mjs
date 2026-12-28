import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { renderFooterLayout, workspaceFooterPresentation } from '../dist/ui/workspace-footer-presentation.js';
import { jimRuntime, pressAll, screenText, startedModel } from './support/jim-runtime-driver.mjs';

const footerRows = (runtime, model) => screenText(runtime.view(model)).slice(-2);

describe('status-line segments in Jim\'s footer (#637)', () => {
  it('shows the wordmark, badge, position, encoding, language and local state without a host', async () => {
    const { runtime } = jimRuntime();
    const model = await startedModel(runtime);
    const [, global] = footerRows(runtime, model);
    for (const part of ['jim.', 'Preview', 'Ln 1, Col 1', 'UTF-8', 'Rust', 'local']) {
      assert.ok(global.includes(part), `${part} in ${JSON.stringify(global)}`);
    }
    assert.equal(global.includes('echo'), false);
  });

  it('follows the cursor', async () => {
    const { runtime } = jimRuntime();
    const model = await pressAll(runtime, await startedModel(runtime), ['l', 'l', 'l']);
    assert.ok(footerRows(runtime, model)[1].includes('Ln 1, Col 4'));
  });

  it('shows the Echo badge and the tick the host reports once Echo is behind it', async () => {
    const { runtime, logged } = jimRuntime({ echo: true });
    let model = await startedModel(runtime);
    model = await pressAll(runtime, model, ['i', 'x', 'escape']);
    const bufferId = model.textAuthority.bufferId;
    const observed = await logged.host.observeWindow({
      bufferId,
      basisHeadId: model.textAuthority.durability.causal.headId,
      startByte: 0,
      endByte: 1,
      maxBytes: 8,
    });
    assert.equal(observed.kind, 'observed');
    const [, global] = footerRows(runtime, model);
    assert.ok(global.includes('Echo'), global);
    assert.ok(global.includes(`echo · tick ${observed.resolvedWorldlineTick}`), global);
    assert.equal(global.includes('local'), false);
  });

  it('keeps the segments in order: wordmark, badge, position, encoding, language, state', async () => {
    const { runtime } = jimRuntime();
    const model = await startedModel(runtime);
    const segments = workspaceFooterPresentation(model).statusSegments;
    assert.deepEqual(segments, ['jim.', 'Preview', 'Ln 1, Col 1', 'UTF-8', 'Rust', 'local']);
  });

  it('leaves the rest of the footer as it was: only the new segments are added', async () => {
    const { runtime } = jimRuntime();
    const model = await startedModel(runtime);
    const presentation = workspaceFooterPresentation(model);
    const render = (statusSegments, width = model.columns) => screenText(renderFooterLayout({
      presentation: { ...presentation, statusSegments },
      width,
      background: presentation.mutedToken,
    }));
    const [bareLocal, bareGlobal] = render([]);
    const [withLocal, withGlobal] = render(presentation.statusSegments);
    assert.equal(withLocal, bareLocal, 'the focused row is untouched');
    assert.ok(withGlobal.trimEnd().endsWith(presentation.globalSummary), 'the summary stays on the right');
    assert.ok(bareGlobal.trimEnd().endsWith(presentation.globalSummary));
    assert.ok(withGlobal.includes(presentation.statusSegments.join('  ')));
  });

  it('never clips the workspace path to fit the segments: trailing segments drop first', async () => {
    const { runtime } = jimRuntime();
    const model = await startedModel(runtime);
    const presentation = { ...workspaceFooterPresentation(model), workspace: '/Users/someone/git/a-long-workspace-name' };
    for (const width of [40, 60, 80, 100, 120]) {
      const [bareLocal, bareGlobal] = screenText(renderFooterLayout({
        presentation: { ...presentation, statusSegments: [] }, width, background: presentation.mutedToken,
      }));
      const rows = screenText(renderFooterLayout({ presentation, width, background: presentation.mutedToken }));
      assert.equal(rows[0], bareLocal, `focused row unchanged at ${width}`);
      if (bareGlobal.trimEnd().includes(presentation.workspace)) assert.ok(rows[1].includes(presentation.workspace), `path whole at ${width}: ${rows[1]}`);
      const shown = presentation.statusSegments.filter((segment) => rows[1].includes(segment));
      assert.deepEqual(shown, presentation.statusSegments.slice(0, shown.length), `only trailing segments drop at ${width}: ${rows[1]}`);
    }
    const wide = screenText(renderFooterLayout({ presentation, width: 120, background: presentation.mutedToken }))[1];
    assert.ok(wide.startsWith('jim.'), 'all segments fit at 120 columns');
  });

  it('keeps the wordmark, badge and authority state before a file is open', async () => {
    const { runtime } = jimRuntime();
    const [model] = runtime.init();
    const segments = workspaceFooterPresentation({ ...model, editor: undefined }).statusSegments;
    assert.deepEqual(segments, ['jim.', 'Preview', 'local']);
  });
});
