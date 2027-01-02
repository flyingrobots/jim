import assert from 'node:assert/strict';
import test from 'node:test';
import { importDist } from './workspace-helpers.mjs';

const request = { bufferKey: 'notes.md', initialText: 'x'.repeat(1024 * 1024), hostBasis: { kind: 'missing' } };

for (const binaryPath of ['/usr/bin/false', '/missing-jim-host-binary-937']) {
  test(`unavailable host ${binaryPath} settles writes and closes without crashing`, { timeout: 5000 }, async () => {
    const { createEchoTextContractHostProcess } = await importDist('adapters', 'echo-text-contract-host-process.js');
    const host = createEchoTextContractHostProcess({ binaryPath });
    const results = await Promise.all([host.openBuffer(request), host.openBuffer(request)]);
    await host.close();
    results.push(await host.openBuffer(request));
    for (const outcome of results) {
      assert.equal(outcome.kind, 'obstructed');
      assert.equal(outcome.code, 'echo-host-unavailable');
    }
  });
}

test('closing immediately after a failed spawn does not need an exit event', { timeout: 5000 }, async () => {
  const { createEchoTextContractHostProcess } = await importDist('adapters', 'echo-text-contract-host-process.js');
  const host = createEchoTextContractHostProcess({ binaryPath: '/missing-jim-host-binary-937' });
  await host.close();
  await host.close();
});
