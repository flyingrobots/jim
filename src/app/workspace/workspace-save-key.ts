import type { Cmd, KeyMsg } from '@flyingrobots/bijou-tui';
import type { WorkspaceKeyBindingContext } from './key-binding-context.js';
import type { WorkspaceModel } from './model.js';
import type { WorkspaceMsg } from './msg.js';
import { WorkspaceKeys } from './workspace-key.js';
import { makeByteOffset } from '../../domain/graph-rope-coordinates.js';
import type { WorkspaceTextReadingCache } from './workspace-text-reading-cache.js';
import { createWorkspaceTextExportCmd } from './workspace-text-commands.js';
import {
  WorkspaceTextAuthorityKinds,
  WorkspaceTextIntentStatuses,
  type WorkspaceTextAuthorityOpened,
} from './workspace-text-authority.js';

type KeyBindingResult = [WorkspaceModel, Cmd<WorkspaceMsg>[]];

export function updateSaveKey(
  msg: KeyMsg,
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
): KeyBindingResult | undefined {
  if (!msg.ctrl || msg.alt || msg.key !== WorkspaceKeys.S) {
    return undefined;
  }
  return saveWorkspace(model, context);
}

export function saveWorkspace(
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
): KeyBindingResult {
  if (model.editor == null) {
    return [model, []];
  }
  if (model.textAuthority.kind === WorkspaceTextAuthorityKinds.Opened) {
    return saveProductionText(model, context);
  }
  return [model, []];
}

function saveProductionText(
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
): KeyBindingResult {
  if (
    model.textAuthority.kind !== WorkspaceTextAuthorityKinds.Opened
    || model.textAuthority.readOnly || model.editor?.readOnly
    || model.textAuthority.cache == null
    || hasUnresolvedTextIntent(model.textAuthority)
  ) {
    return [model, []];
  }
  const requestId = model.textRequestId + 1;
  const base = {
    requestId,
    filePath: model.textAuthority.filePath,
    bufferId: model.textAuthority.bufferId,
    productionTextSession: context.deps.productionTextSession,
    atMs: context.nowMs(),
  };
  return [{
    ...model,
    textRequestId: requestId,
  }, [
    createWorkspaceTextExportCmd({
      ...base,
      basisHeadId: model.textAuthority.cache.textBasis.basisHeadId,
      byteRange: exportExtent(model.textAuthority.cache),
      hostBasis: model.textAuthority.hostBasis,
      hostFingerprint: model.textAuthority.hostFingerprint,
      priorExportReadingId: model.textAuthority.lastExportReadingId,
      editorFile: context.deps.editorFile,
    }),
  ]];
}

function exportExtent(cache: WorkspaceTextReadingCache) {
  const { projection, textBasis } = cache;
  if (!projection?.basis || projection.basis.headId !== textBasis.basisHeadId) return textBasis.byteRange;
  const start = makeByteOffset(0);
  const end = makeByteOffset(projection.basis.byteLength);
  return start.ok && end.ok ? { startByte: start.value, endByte: end.value } : textBasis.byteRange;
}

export function hasUnresolvedProductionTextIntent(model: WorkspaceModel): boolean {
  return model.textAuthority.kind === WorkspaceTextAuthorityKinds.Opened && hasUnresolvedTextIntent(model.textAuthority);
}

function hasUnresolvedTextIntent(authority: WorkspaceTextAuthorityOpened): boolean {
  if (authority.unobservedTextBasis != null) return true;
  const status = authority.pendingIntentStatus;
  // A refused proposal leaves the previously observed head available for a fresh save.
  return status != null && status !== WorkspaceTextIntentStatuses.Admitted && status !== WorkspaceTextIntentStatuses.Obstructed;
}
