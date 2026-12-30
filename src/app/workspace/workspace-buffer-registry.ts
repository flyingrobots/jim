import type { GraftInfo } from '../../ports/graft-session.js';
import type { SourceHighlightReading } from '../../ports/source-highlighter.js';
import { FocusPanes } from '../../ui/panel-focus.js';
import type { SourceHighlightCoverage } from '../source-highlight-session.js';
import type { EditorState } from './editor/model.js';
import type { WorkspaceModel } from './model.js';
import { ViewModes } from './view-mode.js';
import {
  WorkspaceTextAuthorityKinds,
  type WorkspaceTextAuthorityOpened,
} from './workspace-text-authority.js';
import type { WorkspaceMaterializationKind } from './workspace-materialization.js';

export interface WorkspaceBufferRecord {
  readonly bufferId: string;
  readonly pathBinding: string;
  readonly textAuthority: WorkspaceTextAuthorityOpened;
  readonly editorProjection: EditorState;
  readonly materializationState: WorkspaceMaterializationKind;
  readonly sourceHighlight?: SourceHighlightReading;
  readonly sourceHighlightCoverage?: SourceHighlightCoverage;
  readonly graftInfo?: GraftInfo;
  readonly graftOutdated?: boolean;
  readonly graftSelectedIndex: number;
  readonly lastActivatedAt: number;
}

export type WorkspaceBufferRegistry = Readonly<Record<string, WorkspaceBufferRecord>>;

export function emptyWorkspaceBufferRegistry(): WorkspaceBufferRegistry {
  return {};
}

export function findWorkspaceBufferRecordByPath(
  model: WorkspaceModel,
  pathBinding: string,
): WorkspaceBufferRecord | undefined {
  return Object.values(workspaceBuffers(model)).find((record) => record.pathBinding === pathBinding);
}

function activeRegisters(model: WorkspaceModel): WorkspaceModel['carriedRegisters'] {
  if (!model.editor) return model.carriedRegisters;
  const { register, registers } = model.editor;
  return { register, registers };
}

// Work still running for the buffer being left must not describe the one shown next.
function supersededRequests(model: WorkspaceModel): Pick<WorkspaceModel, 'graftRequestId' | 'sourceHighlightRequestId'> {
  return { graftRequestId: model.graftRequestId + 1, sourceHighlightRequestId: model.sourceHighlightRequestId + 1 };
}

export function clearActiveWorkspaceBuffer(model: WorkspaceModel): WorkspaceModel {
  return {
    ...model,
    activeBufferId: undefined,
    carriedRegisters: activeRegisters(model),
    editor: undefined,
    ...supersededRequests(model),
    sourceHighlight: undefined,
    sourceHighlightCoverage: undefined,
    sourceHighlightLoading: false,
    graftInfo: undefined,
    graftOutdated: undefined,
    graftLoading: false,
    graftSelectedIndex: 0,
    expandedProjectionLaneIndex: undefined,
  };
}

export function activateWorkspaceBufferRecord(
  model: WorkspaceModel,
  record: WorkspaceBufferRecord,
  atMs: number,
): WorkspaceModel {
  const editor = { ...record.editorProjection, ...activeRegisters(model) };
  const activated = {
    ...record,
    editorProjection: editor,
    lastActivatedAt: atMs,
  };
  return {
    ...model,
    // An inactive refresh records its host request without superseding the active editor's pending work.
    // Advance on activation so the next save is newer than that refresh.
    textRequestId: Math.max(model.textRequestId, record.textAuthority.lastHostRequestId ?? model.textRequestId),
    activeBufferId: record.bufferId,
    buffers: {
      ...workspaceBuffers(model),
      [record.bufferId]: activated,
    },
    editor,
    carriedRegisters: undefined,
    textAuthority: record.textAuthority,
    viewMode: ViewModes.Source,
    focusPane: FocusPanes.Editor,
    fileSearchEditing: false,
    ...supersededRequests(model),
    sourceHighlight: record.sourceHighlight,
    sourceHighlightCoverage: record.sourceHighlightCoverage,
    sourceHighlightLoading: false,
    graftInfo: record.graftInfo,
    graftOutdated: record.graftOutdated,
    graftLoading: false,
    graftSelectedIndex: record.graftSelectedIndex,
    expandedProjectionLaneIndex: undefined,
  };
}

export function syncActiveWorkspaceBufferRecord(model: WorkspaceModel): WorkspaceModel {
  const record = activeWorkspaceBufferRecord(model);
  if (record == null) {
    return model;
  }
  const buffers = workspaceBuffers(model);
  const existing = buffers[record.bufferId];
  if (model.activeBufferId === record.bufferId && sameWorkspaceBufferRecord(existing, record)) {
    return model;
  }
  return {
    ...model,
    activeBufferId: record.bufferId,
    buffers: {
      ...buffers,
      [record.bufferId]: record,
    },
  };
}

function activeWorkspaceBufferRecord(model: WorkspaceModel): WorkspaceBufferRecord | undefined {
  const authority = model.textAuthority;
  const editor = model.editor;
  if (authority?.kind !== WorkspaceTextAuthorityKinds.Opened || editor == null) {
    return undefined;
  }
  const existing = workspaceBuffers(model)[authority.bufferId];
  return {
    bufferId: authority.bufferId,
    pathBinding: authority.filePath,
    textAuthority: authority,
    editorProjection: editor,
    materializationState: authority.materialization,
    sourceHighlight: sourceHighlightForEditor(model, editor),
    sourceHighlightCoverage: model.sourceHighlightCoverage,
    graftInfo: graftInfoForEditor(model, editor),
    graftOutdated: model.graftLoading || model.graftOutdated,
    graftSelectedIndex: model.graftSelectedIndex,
    lastActivatedAt: existing?.lastActivatedAt ?? model.time,
  };
}

function workspaceBuffers(model: WorkspaceModel): WorkspaceBufferRegistry {
  return model.buffers ?? emptyWorkspaceBufferRegistry();
}

function sourceHighlightForEditor(
  model: WorkspaceModel,
  editor: EditorState,
): SourceHighlightReading | undefined {
  return model.sourceHighlight?.path === editor.path ? model.sourceHighlight : undefined;
}

function graftInfoForEditor(model: WorkspaceModel, editor: EditorState): GraftInfo | undefined {
  return model.graftInfo?.path === editor.path ? model.graftInfo : undefined;
}

function sameWorkspaceBufferRecord(
  existing: WorkspaceBufferRecord | undefined,
  next: WorkspaceBufferRecord,
): boolean {
  if (existing == null) {
    return false;
  }
  return [
    existing.pathBinding === next.pathBinding,
    existing.textAuthority === next.textAuthority,
    existing.editorProjection === next.editorProjection,
    existing.materializationState === next.materializationState,
    existing.sourceHighlight === next.sourceHighlight,
    existing.sourceHighlightCoverage === next.sourceHighlightCoverage,
    existing.graftInfo === next.graftInfo,
    existing.graftOutdated === next.graftOutdated,
    existing.graftSelectedIndex === next.graftSelectedIndex,
    existing.lastActivatedAt === next.lastActivatedAt,
  ].every(Boolean);
}
