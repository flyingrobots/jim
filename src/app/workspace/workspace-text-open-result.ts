import { canReadingReplaceWholeEditor } from './workspace-text-reading-cache.js';
import { textByteRangesEqual } from '../../domain/graph-rope-coordinates.js';
import type { TextWindowBasis } from '../../ports/text-authority-evidence.js';
import type { WorkspaceTextOpenBasis } from './workspace-text-open-basis.js';
import type { WorkspaceTextObservedReading } from './workspace-text-observed-reading.js';
import { readingCache } from './workspace-text-observed-reading.js';
import { WorkspaceTextResultKinds, type WorkspaceTextOpenedResult } from './workspace-text-results.js';

export interface WorkspaceTextOpenResultRequest {
  readonly filePath: string;
}

export function openedWorkspaceTextResult(
  request: WorkspaceTextOpenResultRequest,
  basis: WorkspaceTextOpenBasis,
  bufferId: string,
  reading: WorkspaceTextObservedReading,
  importHeadId: string,
): WorkspaceTextOpenedResult {
  const cache = readingCache(bufferId, reading);
  return {
    kind: WorkspaceTextResultKinds.Opened,
    filePath: request.filePath,
    bufferId,
    readOnly: basis.readOnly,
    materialization: basis.materialization,
    hostBasis: basis.hostBasis,
    hostFingerprint: basis.hostFingerprint,
    importHeadId,
    initialLines: cache.lines,
    cache,
  };
}

export function completeOpenReading(result: WorkspaceTextOpenedResult, basis: TextWindowBasis): boolean {
  return canReadingReplaceWholeEditor(result.cache)
    && result.cache.textBasis.basisHeadId === basis.basisHeadId
    && textByteRangesEqual(result.cache.textBasis.byteRange, basis.byteRange);
}
