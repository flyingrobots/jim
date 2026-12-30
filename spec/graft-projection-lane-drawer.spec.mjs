import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist, mockJeditTheme } from './workspace-helpers.mjs';

const DRAWER_WIDTH = 60;
const HEADING_ROW = 6;

function projectionLane(overrides = {}) {
  return {
    title: 'wesley schema',
    state: 'available',
    metadata: [{ label: 'profile', value: 'echo-contract-sdl' }],
    summaryLines: ['descriptor: echoContractHost'],
    ...overrides,
  };
}

function drawerModel(projection) {
  return {
    editor: {},
    graftInfo: {
      path: '/repo/schema.graphql',
      relativePath: 'schema.graphql',
      projectionSource: 'live-buffer',
      projectionPosture: 'current',
      outlineItems: [],
      changeLines: [],
      ...projection,
    },
    graftLoading: false,
    graftSelectedIndex: 0,
    jeditTheme: mockJeditTheme(),
  };
}

/** Rows of the painted Graft drawer inside its one-cell padding, top to bottom. */
async function drawerRows(projection, height) {
  const { renderDrawer } = await importDist('app', 'workspace', 'viewer-drawers.js');
  const surface = renderDrawer('graft', drawerModel(projection), DRAWER_WIDTH, height);
  return Array.from({ length: surface.height }, (_row, y) => (
    Array.from({ length: surface.width }, (_cell, x) => surface.get(x, y).char).join('').trim()
  )).slice(1, -1);
}

test('Graft drawer keeps a projection title with control characters on one row', async () => {
  const height = 13;
  const control = await drawerRows({ projectionLanes: [projectionLane()] }, height);
  assert.deepEqual(control.slice(HEADING_ROW), [
    'wesley schema',
    'state: available',
    'profile: echo-contract-sdl',
    'descriptor: echoContractHost',
    'outline',
  ]);

  const titles = [
    ['wesley\nschema', 'wesley\\nschema'],
    ['wesley\rschema', 'wesley\\rschema'],
    ['wesley\r\nschema\nv1', 'wesley\\r\\nschema\\nv1'],
    ['wesley\tschema', 'wesley\\tschema'],
    ['wesley\u001b[2Jschema', 'wesley\\u001b[2Jschema'],
    ['wesley\u0085schema', 'wesley\\u0085schema'],
    ['wesley\u009b2Jschema', 'wesley\\u009b2Jschema'],
    ['wesley\u2028schema', 'wesley\\u2028schema'],
  ];
  for (const [title, heading] of titles) {
    const rows = await drawerRows({ projectionLanes: [projectionLane({ title })] }, height);
    assert.equal(rows[HEADING_ROW], heading);
    assert.deepEqual(rows.toSpliced(HEADING_ROW, 1), control.toSpliced(HEADING_ROW, 1), heading);
  }
});

test('Graft drawer lists Echo Target IR metadata before its digest', async () => {
  const rows = await drawerRows({
    edictCoreProjection: { state: 'available', digest: 'sha256:2222', summaryLines: ['review: apiVersion'] },
    echoTargetIrProjection: {
      state: 'available',
      digest: 'sha256:3333',
      domain: 'echo.span-ir/v1',
      targetCoordinate: 'echo.dpo@1',
      targetProfileDigest: 'sha256:1111',
      summaryLines: ['review: intents'],
    },
  }, 22);
  assert.deepEqual(rows.slice(HEADING_ROW, rows.indexOf('outline')), [
    'Ambyte Core',
    'state: available',
    'core digest: sha256:2222',
    'review: apiVersion',
    'echo target ir',
    'state: available',
    'domain: echo.span-ir/v1',
    'target: echo.dpo@1',
    'target profile: sha256:1111',
    'target ir digest: sha256:3333',
    'review: intents',
  ]);
});

test('Graft drawer lists every generic lane row in the same order', async () => {
  const digest = { label: 'schema digest', value: 'sha256:4444' };
  const rows = await drawerRows({
    projectionLanes: [projectionLane({ digest }), projectionLane({ digest, metadata: [] }), projectionLane()],
  }, 26);
  assert.deepEqual(rows.slice(HEADING_ROW, rows.indexOf('outline')), [
    'wesley schema',
    'state: available',
    'profile: echo-contract-sdl',
    'schema digest: sha256:4444',
    'descriptor: echoContractHost',
    'wesley schema',
    'state: available',
    'schema digest: sha256:4444',
    'descriptor: echoContractHost',
    'wesley schema',
    'state: available',
    'profile: echo-contract-sdl',
    'descriptor: echoContractHost',
  ]);
});
