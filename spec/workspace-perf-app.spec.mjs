import assert from 'node:assert/strict';
import test from 'node:test';
import { createSurface, stringToSurface } from '@flyingrobots/bijou';
import { importDist, surfaceText } from './workspace-helpers.mjs';
import { mockPerfTitleModel, surfaceOnlyApp } from './workspace-runtime-fixtures.mjs';

const OVERLAY_STATES = [false, true];
const SURFACE_METHODS = ['clear', 'get', 'set', 'setRGB', 'fill', 'blit', 'transform', 'getRow', 'setRow', 'clone'];

async function perfView(output, perfVisible) {
  const { createPerfApp } = await importDist('adapters', 'workspace-perf-app.js');
  const model = { ...mockPerfTitleModel(), perfVisible };
  const app = createPerfApp({ ...surfaceOnlyApp(model), view: () => output }, { initialPerfVisible: perfVisible });
  return () => app.view(app.init()[0]);
}

/** A real surface with one member replaced, so each case has a single defect. */
function surfaceWith(member, value) {
  return Object.defineProperty(createSurface(4, 2), member, { value });
}

test('perf app refuses malformed surface output by name with the overlay on and off', async () => {
  const malformed = {
    'string and null dimensions with uncallable accessors': { width: '80', height: null, set: 'not callable', get: 42 },
    'accessors only': { width: 4, height: 2, set: () => undefined, get: () => ({ char: ' ' }) },
    'string width': surfaceWith('width', '4'),
    'null height': surfaceWith('height', null),
    'fractional width': surfaceWith('width', 1.5),
    'negative height': surfaceWith('height', -1),
    'NaN width': surfaceWith('width', Number.NaN),
    ...Object.fromEntries(SURFACE_METHODS.map((method) => [`uncallable ${method}`, surfaceWith(method, 'not callable')])),
    'cells that are not a list': surfaceWith('cells', null),
    'no output': undefined,
  };
  for (const [name, output] of Object.entries(malformed)) {
    for (const perfVisible of OVERLAY_STATES) {
      const view = await perfView(output, perfVisible);
      assert.throws(view, { name: 'WorkspacePerfOverlayError' }, `${name}, overlay ${perfVisible ? 'on' : 'off'}`);
    }
  }
});

test('perf app renders ordinary surfaces with the overlay on and off', async () => {
  const surface = stringToSurface('workspace', 40, 20);
  assert.equal((await perfView(surface, false))(), surface);

  const overlaid = (await perfView(surface, true))();
  assert.match(surfaceText(overlaid), /jedit perf/);
  assert.equal(overlaid.width, surface.width);
  assert.equal(overlaid.height, surface.height);
  assert.doesNotMatch(surfaceText(surface), /jedit perf/);

  const empty = createSurface(0, 0);
  assert.equal((await perfView(empty, false))(), empty);
});

test('perf app still refuses layout views with the overlay on and off', async () => {
  const layout = { rect: { x: 0, y: 0, width: 40, height: 20 }, children: [], surface: stringToSurface('workspace', 40, 20) };
  for (const perfVisible of OVERLAY_STATES) {
    assert.throws(await perfView(layout, perfVisible), {
      name: 'WorkspacePerfOverlayError',
      message: 'perf overlay requires surface view output',
    });
  }
});
