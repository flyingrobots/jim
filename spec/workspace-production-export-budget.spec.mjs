import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { REPO_ROOT } from './dist-helpers.mjs';
import { createEchoTextContractHostProcess } from '../dist/adapters/echo-text-contract-host-process.js';
import { createWorkspaceProductionTextSession } from '../dist/adapters/workspace-production-text-session.js';
import { createWorkspaceTextRecoveryCmd, defaultWorkspaceTextAperture } from '../dist/app/workspace/workspace-text-commands.js';

for (const [lineCount, line] of [[1000, '\n'], [4096, 'x\n'], [8192, '\n']]) {
  test(`native snapshot covers ${lineCount} short lines with their full metadata`, async t => {
    const walDirectory = mkdtempSync(path.join(tmpdir(), 'jim-snapshot-'));
    const host = createEchoTextContractHostProcess({ cwd: REPO_ROOT, walDirectory });
    t.after(async () => {
      await host.close();
      rmSync(walDirectory, { recursive: true, force: true });
    });
    const session = createWorkspaceProductionTextSession(host);
    const initialText = line.repeat(lineCount);
    const opened = await session.openBuffer({
      bufferKey: 'short-lines', initialText, hostBasis: { kind: 'missing' }, atMs: 1,
    });
    assert.equal(opened.kind, 'opened', opened.obstruction?.issue.message);
    const snapshot = await session.exportSnapshot({
      bufferId: opened.bufferId, ...opened.textBasis, atMs: 2,
    });
    assert.equal(snapshot.kind, 'exported', snapshot.obstruction?.issue.message);
    assert.equal(snapshot.basisHeadId, opened.textBasis.basisHeadId);
    assert.equal(snapshot.text, initialText);
    const recovery = createWorkspaceTextRecoveryCmd({
      productionTextSession: session, bufferId: opened.bufferId, ...opened.textBasis,
      aperture: { ...defaultWorkspaceTextAperture(), maxBytes: 4 },
      filePath: 'short-lines', requestId: 1, atMs: 3,
    });
    const { result } = await recovery();
    assert.equal(result.cache?.coverage, 'full', result.issue?.message);
    assert.equal(result.cache.lines.join('\n'), initialText);
  });
}
