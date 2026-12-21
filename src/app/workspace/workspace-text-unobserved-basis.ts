import type { TextWindowBasis } from '../../ports/text-authority-evidence.js';
import type { WorkspaceTextAuthorityOpened } from './workspace-text-authority.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';

export function workspaceTextAuthorityWithUnobservedBasis(
  authority: WorkspaceTextAuthorityOpened,
  unobservedTextBasis: TextWindowBasis,
): WorkspaceTextAuthorityOpened {
  return { ...authority, unobservedTextBasis };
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
