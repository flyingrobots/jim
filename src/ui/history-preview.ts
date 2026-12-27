import { createSurface, stringToSurface, type Surface } from '@flyingrobots/bijou';
import { HistoryPreviewKinds, type HistoryPreviewView } from '../app/workspace/history-preview.js';
import type { JeditTheme } from './jedit-theme.js';
import { renderSourceViewer } from './source-viewer.js';

const FIRST_CELL = 0;
const STRIP_HEIGHT = 1;
const PREVIEW_LABEL = 'Preview ';
const LIVE_LABEL = 'Live ';

/** Standalone source surface for the History driver. No live highlights or edit markers. */
export function renderHistoryPreview(view: HistoryPreviewView, theme: JeditTheme, width: number, height: number): Surface {
  const screen = createSurface(width, height);
  const heading = PREVIEW_LABEL + (view.kind === HistoryPreviewKinds.Ready ? view.basisHeadId : view.kind);
  screen.blit(stringToSurface(heading, width, STRIP_HEIGHT), FIRST_CELL, FIRST_CELL);
  const bodyHeight = height - STRIP_HEIGHT - STRIP_HEIGHT;
  if (view.kind === HistoryPreviewKinds.Ready && bodyHeight > FIRST_CELL) {
    const body = createSurface(width, bodyHeight);
    renderSourceViewer(body, view.editor, undefined, {
      viewport: { width, height: bodyHeight }, theme, leftPad: FIRST_CELL, topPad: FIRST_CELL,
    });
    screen.blit(body, FIRST_CELL, STRIP_HEIGHT);
  }
  screen.blit(stringToSurface(LIVE_LABEL + view.liveHeadId, width, STRIP_HEIGHT), FIRST_CELL, height - STRIP_HEIGHT);
  return screen;
}
