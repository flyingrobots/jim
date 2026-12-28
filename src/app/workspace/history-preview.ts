import type { KeyMsg } from '@flyingrobots/bijou-tui';
import { textByteRangesEqual } from '../../domain/graph-rope-coordinates.js';
import type { TextWindowBasis, TextWindowReading } from '../../ports/text-authority-evidence.js';
import type { EditorState } from './editor/model.js';
import type { WorkspaceModel } from './model.js';
import { ProductionTextSessionOutcomeKinds, type ProductionTextSession } from './production-text-session.js';
import { WorkspaceKeys } from './workspace-key.js';
import { WorkspaceTextAuthorityKinds, type WorkspaceTextAuthorityOpened, hasVisibleOptimisticText, projectedSourceWindow } from './workspace-text-authority.js';
import { defaultWorkspaceTextAperture } from './workspace-text-commands.js';
import { readingCache } from './workspace-text-observed-reading.js';
import { canReadingReplaceWholeEditor, editorFromFullWorkspaceTextReadingCache } from './workspace-text-reading-cache.js';

export const HistoryPreviewKinds = Object.freeze({
  Loading: 'loading', Ready: 'ready', Incomplete: 'incomplete', Unavailable: 'unavailable',
} as const);

const FIRST_BYTE = 0;
const APERTURE = Object.freeze(defaultWorkspaceTextAperture());

interface LiveBasis {
  readonly bufferId: string;
  readonly worldlineId: string;
  readonly liveHeadId: string;
}

/** A History event alone does not establish a resulting text head. */
export interface HistorySelection extends LiveBasis {
  readonly receipt: string;
  readonly textBasis?: TextWindowBasis;
}

type PreviewContent =
  | { readonly kind: typeof HistoryPreviewKinds.Ready; readonly editor: EditorState; readonly basisHeadId: string }
  | { readonly kind: typeof HistoryPreviewKinds.Loading | typeof HistoryPreviewKinds.Incomplete | typeof HistoryPreviewKinds.Unavailable };

export type HistoryPreviewView = LiveBasis & { readonly receipt: string } & PreviewContent;

interface PreviewRequest extends LiveBasis {
  readonly path: string;
  readonly focus: WorkspaceModel['focusPane'];
  readonly requestId: number;
  readonly receipt: string;
  content: PreviewContent;
}

function previewBlocked(authority: WorkspaceTextAuthorityOpened): boolean {
  const missingStatus = authority.pendingClientSeq !== undefined && authority.pendingIntentStatus == null;
  return missingStatus || authority.unobservedTextBasis != null || hasVisibleOptimisticText(authority);
}

function confirmedCache(model: WorkspaceModel) {
  const authority = model.textAuthority;
  if (authority.kind !== WorkspaceTextAuthorityKinds.Opened || !model.editor) return;
  if (previewBlocked(authority)) return;
  if (model.editor.path !== authority.filePath || !projectedSourceWindow(authority)) return;
  return authority.cache;
}

function liveBasis(model: WorkspaceModel): LiveBasis | undefined {
  const cache = confirmedCache(model);
  if (!cache || cache.bufferId !== model.activeBufferId) return;
  const { worldlineId, headId } = cache.materialization.key.basis;
  if (!worldlineId || !headId || cache.textBasis.basisHeadId !== headId) return;
  return { bufferId: cache.bufferId, worldlineId, liveHeadId: headId };
}

function matches(live: LiveBasis, selection: LiveBasis) {
  return selection.bufferId === live.bufferId && selection.worldlineId === live.worldlineId && selection.liveHeadId === live.liveHeadId;
}

function validBasis(basis: TextWindowBasis) {
  const { startByte, endByte } = basis.byteRange;
  return Boolean(basis.basisHeadId) && startByte.value === FIRST_BYTE && Number.isSafeInteger(endByte.value) && endByte.value >= FIRST_BYTE;
}

function completeExtent(selected: TextWindowBasis, reading: TextWindowReading) {
  const end = selected.byteRange.endByte.value;
  return textByteRangesEqual(selected.byteRange, reading.textBasis.byteRange)
    && reading.projection.byteRange.startByte === FIRST_BYTE && reading.projection.byteRange.endByte === end
    && reading.projection.basis.byteLength === end && reading.byteLength === end && end <= APERTURE.maxBytes;
}

function previewContent(request: PreviewRequest, selected: TextWindowBasis, reading: TextWindowReading): PreviewContent {
  if (!reading.readingId || reading.materialization.identitySource != null
    || reading.materialization.key.basis.worldlineId !== request.worldlineId
    || reading.textBasis.basisHeadId !== selected.basisHeadId
    || reading.projection.basisHeadId !== selected.basisHeadId) return { kind: HistoryPreviewKinds.Unavailable };
  const cache = readingCache(request.bufferId, reading);
  if (!canReadingReplaceWholeEditor(cache) || !completeExtent(selected, reading)) {
    return { kind: HistoryPreviewKinds.Incomplete };
  }
  return {
    kind: HistoryPreviewKinds.Ready,
    basisHeadId: selected.basisHeadId,
    editor: editorFromFullWorkspaceTextReadingCache({ filePath: request.path, readOnly: true, dirty: false, cache }),
  };
}

/** A disposable view. The caller synchronizes every focus and workspace transition, even A → B → A. */
export class HistoryPreview {
  #current?: PreviewRequest;
  readonly #reader: Pick<ProductionTextSession, 'observeWindow'>;

  constructor(reader: Pick<ProductionTextSession, 'observeWindow'>) {
    this.#reader = reader;
  }

  async select(model: WorkspaceModel, selection: HistorySelection): Promise<void> {
    this.#current = undefined;
    const live = liveBasis(model);
    if (!live || !model.editor) return;
    const { textBasis, receipt } = selection;
    const request: PreviewRequest = {
      ...live, receipt, focus: model.focusPane, path: model.editor.path, requestId: model.textRequestId,
      content: { kind: HistoryPreviewKinds.Unavailable },
    };
    this.#current = request;
    if (!matches(live, selection) || !receipt || !textBasis || !validBasis(textBasis)) return;
    await this.#read(request, textBasis, model.time);
  }

  async #read(request: PreviewRequest, textBasis: TextWindowBasis, atMs: number) {
    request.content = { kind: HistoryPreviewKinds.Loading };
    try {
      const outcome = await this.#reader.observeWindow({
        bufferId: request.bufferId, basisHeadId: textBasis.basisHeadId, byteRange: textBasis.byteRange,
        atMs, aperture: APERTURE,
      });
      if (this.#current !== request) return;
      request.content = outcome.kind === ProductionTextSessionOutcomeKinds.Observed
        ? previewContent(request, textBasis, outcome.observed.value)
        : { kind: HistoryPreviewKinds.Unavailable };
    } catch {
      request.content = { kind: HistoryPreviewKinds.Unavailable };
    }
  }

  /** History owns all keys while previewing. No key here submits an edit. */
  consume(input: KeyMsg): boolean {
    if (!this.#current) return false;
    if (input.key === WorkspaceKeys.Tab || input.key === WorkspaceKeys.Escape) this.#current = undefined;
    return true;
  }

  synchronize(model: WorkspaceModel): void {
    const current = this.#current;
    if (!current) return;
    const live = liveBasis(model);
    if (!live || !matches(live, current) || model.focusPane !== current.focus
      || model.textRequestId !== current.requestId || model.editor?.path !== current.path) this.#current = undefined;
  }

  view(model: WorkspaceModel): HistoryPreviewView | undefined {
    this.synchronize(model);
    if (!this.#current) return;
    const { bufferId, worldlineId, liveHeadId, receipt, content } = this.#current;
    return { bufferId, worldlineId, liveHeadId, receipt, ...content };
  }
}
