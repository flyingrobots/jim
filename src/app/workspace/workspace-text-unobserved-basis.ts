import { WorkspaceTextIntentStatuses } from './workspace-buffer-durability.js';
import type { WorkspaceTextAuthorityOpened } from './workspace-text-authority.js';
import type { WorkspaceTextObstructedResult } from './workspace-text-results.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';

export function workspaceTextAuthorityWithUnobservedBasis(
  authority: WorkspaceTextAuthorityOpened,
  admission: NonNullable<WorkspaceTextObstructedResult['admission']>,
): WorkspaceTextAuthorityOpened {
  return { ...authority, unobservedTextBasis: { ...admission.textBasis, cursorAfter: admission.cursorAfter } };
}

/** A stale receipt must not consume the mode of a newer predicted edit. */
export function admittedRecoveryMode(authority: WorkspaceTextAuthorityOpened) {
  return authority.unobservedTextBasis && authority.pendingIntentStatus === WorkspaceTextIntentStatuses.Admitted
    ? authority.pendingEditorMode
    : undefined;
}

/** A reading settles the owed re-read only at the admitted head; any other reading leaves it owed. */
export function settledUnobservedBasis(
  authority: WorkspaceTextAuthorityOpened,
  cache: WorkspaceTextReadingCache,
): WorkspaceTextAuthorityOpened {
  if (authority.unobservedTextBasis == null || authority.unobservedTextBasis.basisHeadId !== cache.textBasis.basisHeadId) {
    return { ...authority, cache };
  }
  const { unobservedTextBasis: _settled, ...rest } = authority;
  const pendingEditorMode = admittedRecoveryMode(authority) == null ? authority.pendingEditorMode : undefined;
  return { ...rest, cache, lastObstruction: undefined, pendingEditorMode };
}
