import { createSurface, type Surface } from "@flyingrobots/bijou";
import { resolveWorkspaceLayout } from "../../ui/drawer-layout.js";
import { renderWhyInlinePanel } from "../../ui/why-inline-panel.js";
import { sourceCellOffset } from "../../ui/source-window.js";
import { sourceViewerGutterWidth } from "../../ui/source-viewer.js";
import type { WorkspaceModel } from "./model.js";
import { WORKSPACE_INLINE_PANEL_TONE } from "./workspace-inline-panel.js";
import {
  VIEWER_LEFT_PAD,
  VIEWER_TOP_PAD,
  viewerViewport,
} from "./viewport.js";

const INLINE_PANEL_MAX_WIDTH = 74;
const INLINE_PANEL_MAX_ROWS = 12;
const INLINE_PANEL_EDGE_INSET = 1;
const INLINE_PANEL_ROW_STEP = 1;
const INLINE_PANEL_MIN_WIDTH = 1;
const INLINE_PANEL_GUTTER = 1;

export function paintWorkspaceInlinePanelOverlay(
  screen: Surface,
  model: WorkspaceModel,
  bodyTop: number,
  bodyHeight: number,
): void {
  if (model.inlinePanel == null || model.editor == null) {
    return;
  }
  const placement = inlinePanelPlacement(model, bodyTop, bodyHeight);
  if (placement == null) {
    return;
  }
  const panel = renderPanel(model, placement.width);
  const y = resolveWorkspaceInlinePanelY(placement.anchorY, bodyTop, bodyHeight, panel.height);
  clearPanelBand(screen, model, { ...placement, y, height: panel.height });
  screen.blit(panel, placement.x, y);
}

function renderPanel(model: WorkspaceModel, width: number): Surface {
  const panel = model.inlinePanel;
  return renderWhyInlinePanel({
    title: panel?.title ?? "",
    message: panel?.message ?? "",
    detailRows: panel?.detailRows,
    tone: panel?.tone ?? WORKSPACE_INLINE_PANEL_TONE.Info,
    theme: model.jeditTheme,
    width,
    maxRows: INLINE_PANEL_MAX_ROWS,
  });
}

interface PanelBand {
  readonly textX: number;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rightLimit: number;
}

/**
 * The panel owns its rows: the cells between the text origin and the panel,
 * and one cell of gutter after it, are cleared so no document glyph shows
 * beside the panel.
 */
function clearPanelBand(screen: Surface, model: WorkspaceModel, band: PanelBand): void {
  const token = model.jeditTheme.surface.drawer;
  const end = Math.min(band.x + band.width + INLINE_PANEL_GUTTER, band.rightLimit);
  const width = end - band.textX;
  if (width <= 0) {
    return;
  }
  const filler = createSurface(width, band.height);
  filler.fill({
    char: " ",
    fg: token.fg,
    fgRGB: token.fgRGB,
    bg: token.bg,
    bgRGB: token.bgRGB,
    modifiers: token.modifiers == null ? undefined : [...token.modifiers],
    empty: false,
  });
  screen.blit(filler, band.textX, band.y);
}

function inlinePanelPlacement(
  model: WorkspaceModel,
  bodyTop: number,
  bodyHeight: number,
): {
  readonly x: number;
  readonly textX: number;
  readonly rightLimit: number;
  readonly anchorY: number;
  readonly width: number;
} | undefined {
  const editor = model.editor;
  const panel = model.inlinePanel;
  if (editor == null || panel == null) {
    return undefined;
  }
  const layout = resolveWorkspaceLayout(
    model.columns,
    model.fileDrawerProgress,
    model.graftDrawerProgress,
  );
  const viewport = viewerViewport(layout.viewer.width, bodyHeight);
  const anchorViewportRow = panel.anchorRow - editor.scrollRow;
  if (anchorViewportRow < 0 || anchorViewportRow >= viewport.height) {
    return undefined;
  }
  const gutterWidth = sourceViewerGutterWidth(editor.lines.length, panel.anchorRow, model.lineNumberMode);
  const textViewportWidth = Math.max(INLINE_PANEL_MIN_WIDTH, viewport.width - gutterWidth);
  const anchorViewportColumn = sourceCellOffset(editor.lines[panel.anchorRow] ?? "", editor.scrollCol, panel.anchorColumn);
  if (anchorViewportColumn < 0 || anchorViewportColumn >= textViewportWidth) {
    return undefined;
  }
  const textX = layout.viewer.x + VIEWER_LEFT_PAD + gutterWidth;
  const sourceX = textX + anchorViewportColumn;
  const rightLimit = layout.viewer.x + layout.viewer.width;
  const maxWidth = Math.max(INLINE_PANEL_MIN_WIDTH, rightLimit - sourceX - INLINE_PANEL_EDGE_INSET);
  const anchorY = bodyTop + VIEWER_TOP_PAD + anchorViewportRow;
  return { x: sourceX, textX, rightLimit, anchorY, width: Math.min(INLINE_PANEL_MAX_WIDTH, maxWidth) };
}

export function resolveWorkspaceInlinePanelY(
  anchorY: number,
  bodyTop: number,
  bodyHeight: number,
  panelHeight: number,
): number {
  const belowY = anchorY + INLINE_PANEL_ROW_STEP;
  const bodyBottom = bodyTop + bodyHeight;
  return belowY + panelHeight <= bodyBottom
    ? belowY
    : Math.max(bodyTop, anchorY - panelHeight);
}
