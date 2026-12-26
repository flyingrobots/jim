import type { WorkspaceTextAuthorityOpened } from './workspace-text-authority.js';
import type { WorkspaceTextObstructedResult } from './workspace-text-results.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';

export function workspaceTextAuthorityWithUnobservedBasis(
  authority: WorkspaceTextAuthorityOpened,
  admission: NonNullable<WorkspaceTextObstructedResult['admission']>,
): WorkspaceTextAuthorityOpened {
  return { ...authority, unobservedTextBasis: { ...admission.textBasis, cursorAfter: admission.cursorAfter } };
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
  return { ...rest, cache, lastObstruction: undefined };
}
