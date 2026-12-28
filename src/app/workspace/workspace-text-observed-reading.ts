import { snapshotLines } from '../editor-lines.js';
import {
  canReadingReplaceWholeEditor,
  workspaceTextReadingCoverage,
  type WorkspaceTextReadingCache,
} from './workspace-text-reading-cache.js';
import type { HotTextWindowProjection } from '../../ports/text-window-projection.js';
import type { TextWindowBasis } from '../../ports/text-authority-evidence.js';
import type { JeditTextWindowMaterializationProvenance } from '../../ports/jedit-text-window-materialization.js';
import { jeditTextWindowMaterializationProvenanceMatchesProjection } from '../jedit-text-window-materialization-cache.js';

const FIRST_READING_LINE = 0;
const UTF8_ENCODER = new TextEncoder();

export interface WorkspaceTextObservedReading {
  readonly readingId: string;
  readonly textBasis: TextWindowBasis;
  readonly projection?: HotTextWindowProjection;
  readonly materialization: JeditTextWindowMaterializationProvenance;
  readonly lines: readonly { readonly lineNumber?: number; readonly text: string }[];
  readonly startLine?: number;
  readonly lineCount: number;
  readonly totalLineCount?: number;
  readonly hasMoreBefore?: boolean;
  readonly hasMoreAfter?: boolean;
  readonly cursorLine: number;
  readonly viewportLineCount: number;
  readonly truncated: boolean;
}

export function readingCache(
  bufferId: string,
  reading: WorkspaceTextObservedReading,
): WorkspaceTextReadingCache {
  const lines = Object.freeze(cacheLines(reading));
  const returnedLineCount = reading.lines.length;
  const startLine = readingStartLine(reading);
  const totalLineCount = reading.totalLineCount ?? Math.max(reading.lineCount, startLine + returnedLineCount);
  const hasMoreBefore = reading.hasMoreBefore ?? startLine > FIRST_READING_LINE;
  const hasMoreAfter = reading.hasMoreAfter ?? startLine + returnedLineCount < totalLineCount;
  const cache = {
    bufferId,
    readingId: reading.readingId,
    textBasis: reading.textBasis,
    projection: validatedProjection(reading, lines),
    materialization: reading.materialization,
    lines,
    coverage: workspaceTextReadingCoverage({
      startLine,
      returnedLineCount,
      totalLineCount,
      hasMoreBefore,
      hasMoreAfter,
      truncated: reading.truncated,
    }),
    lineCount: totalLineCount,
    startLine,
    returnedLineCount,
    totalLineCount,
    hasMoreBefore,
    hasMoreAfter,
    cursorLine: reading.cursorLine,
    viewportLineCount: reading.viewportLineCount,
    truncated: reading.truncated,
  };
  rememberSnapshot(cache);
  return cache;
}

// Associate immutable lines with their provenance without retaining a second reading.
const snapshotHeads = new WeakMap<readonly string[], {
  readonly bufferId: string;
  readonly worldlineId: string;
  readonly headId: string;
}>();

function rememberSnapshot(cache: WorkspaceTextReadingCache): void {
  const projection = cache.projection;
  if (!projection || !canReadingReplaceWholeEditor(cache)) return;
  const { worldlineId, headId } = projection.basis;
  if (headId === cache.textBasis.basisHeadId) snapshotHeads.set(cache.lines, { bufferId: cache.bufferId, worldlineId, headId });
}

export function canDisplayCompleteSnapshot(lines: readonly string[] | undefined, cache: WorkspaceTextReadingCache | undefined): boolean {
  if (canReadingReplaceWholeEditor(cache)) return true;
  const snapshot = lines && snapshotHeads.get(lines);
  return snapshot != null && cache?.bufferId === snapshot.bufferId
    && cache.projection?.basis.worldlineId === snapshot.worldlineId
    && cache.projection.basisHeadId === snapshot.headId
    && cache.textBasis.basisHeadId === snapshot.headId;
}

// Hosts omit one trailing CR from each line record, including at a window boundary.
// The editor rejoins lines with LF for byte positions and saves, so retain the raw CR.
function cacheLines(reading: WorkspaceTextObservedReading): readonly string[] {
  const lines = reading.lines.map((line) => line.text);
  const text = reading.projection?.text;
  if (!text?.includes('\r')) {
    return lines;
  }
  const raw = snapshotLines(text);
  if (raw.length !== lines.length || !raw.every((line, index) =>
    line === lines[index] || line.replace(/\r$/, '') === lines[index])) {
    throw new WorkspaceTextProjectionError();
  }
  return raw;
}

function validatedProjection(
  reading: WorkspaceTextObservedReading,
  lines: readonly string[],
): HotTextWindowProjection | undefined {
  if (reading.projection == null) {
    return undefined;
  }
  if (!workspaceTextProjectionMatchesLines(reading.projection, lines)
    || !jeditTextWindowMaterializationProvenanceMatchesProjection(
      reading.materialization,
      reading.projection,
    )) {
    throw new WorkspaceTextProjectionError();
  }
  return reading.projection;
}

export function workspaceTextProjectionMatchesLines(
  projection: HotTextWindowProjection,
  lines: readonly string[],
): boolean {
  return projection.text === lines.join('\n')
    && validProjectionRange(projection)
    && projection.support.every((support) => supportWithinProjection(support.byteRange, projection.byteRange));
}

function validProjectionRange(projection: HotTextWindowProjection): boolean {
  const { startByte, endByte } = projection.byteRange;
  return projection.basisHeadId.length > 0
    && Number.isInteger(startByte)
    && Number.isInteger(endByte)
    && startByte >= FIRST_READING_LINE
    && startByte <= endByte
    && UTF8_ENCODER.encode(projection.text).length === endByte - startByte;
}

function supportWithinProjection(
  support: HotTextWindowProjection['byteRange'],
  projection: HotTextWindowProjection['byteRange'],
): boolean {
  return Number.isInteger(support.startByte)
    && Number.isInteger(support.endByte)
    && support.startByte >= projection.startByte
    && support.startByte <= support.endByte
    && support.endByte <= projection.endByte;
}

export class WorkspaceTextProjectionError extends Error {
  public constructor() {
    super('Workspace text cache projection does not match its rendered lines.');
    this.name = 'WorkspaceTextProjectionError';
  }
}

function readingStartLine(reading: WorkspaceTextObservedReading): number {
  return reading.startLine
    ?? reading.lines[0]?.lineNumber
    ?? FIRST_READING_LINE;
}
