import { createWorkspaceEchoAppHarness } from './workspace-echo-app-harness.mjs';

function testTextBasis(endByte, basisHeadId) {
  return {
    basisHeadId,
    byteRange: {
      startByte: { kind: 'utf8-byte-offset', value: 0 },
      endByte: { kind: 'utf8-byte-offset', value: endByte },
    },
  };
}

async function openedHarness(options = {}) {
  const harness = await createWorkspaceEchoAppHarness({
    readings: ['before edit', 'after edit'],
    ...options,
  });
  await harness.runFirst(await harness.key('enter'));
  harness.setModel({
    ...harness.model,
    focusPane: 'editor',
    fileDrawerOpen: false,
  });
  return harness;
}

export {
  testTextBasis,
  openedHarness,
};
