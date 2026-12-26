import { type Cell, type Surface } from '@flyingrobots/bijou';

/** Nominal CSS-pixel cell, used until the font is measured. */
export const CELL_W = 8.4;
export const CELL_H = 17;
export const FONT_SIZE_PX = 13;
export const FONT_STACK = 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace';
/** The font at device scale: the canvas is painted in device pixels. */
export function fontFor(dpr: number): string {
  return `${FONT_SIZE_PX * safeDpr(dpr)}px ${FONT_STACK}`;
}
export const PAGE_BG = '#070a12';

/** A cell measured in whole device pixels. `cellW`/`cellH` are the CSS size those pixels occupy. */
export interface CellMetrics {
  readonly dpr: number;
  readonly cellWDev: number;
  readonly cellHDev: number;
  readonly cellW: number;
  readonly cellH: number;
}

export interface CellRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

function safeDpr(dpr: number): number {
  return Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
}

/** Snap a glyph advance and a line height (CSS px) to whole device pixels. */
export function cellMetrics(dpr: number, glyphW: number = CELL_W, lineH: number = CELL_H): CellMetrics {
  const d = safeDpr(dpr);
  // Round the advance up so neighbouring glyphs never overlap.
  const cellWDev = Math.max(1, Math.ceil(glyphW * d - 0.01));
  const cellHDev = Math.max(1, Math.round(lineH * d));
  return { dpr: d, cellWDev, cellHDev, cellW: cellWDev / d, cellH: cellHDev / d };
}

/** Measure the cell from the actual font, falling back to the nominal advance. */
export function measureCellMetrics(ctx: CanvasRenderingContext2D | null | undefined, dpr: number): CellMetrics {
  let glyphW = CELL_W;
  if (ctx && typeof ctx.measureText === 'function') {
    const d = safeDpr(dpr);
    ctx.font = fontFor(d);
    const w = ctx.measureText('M').width / d;
    if (Number.isFinite(w) && w > 0) glyphW = w;
  }
  return cellMetrics(dpr, glyphW, CELL_H);
}

/** Integer device-pixel rectangle of a run of cells. Adjacent runs share an edge exactly. */
export function cellRect(col: number, row: number, m: CellMetrics, span = 1): CellRect {
  return { x: col * m.cellWDev, y: row * m.cellHDev, w: span * m.cellWDev, h: m.cellHDev };
}

/** Backing-store size: the whole grid, or the whole viewport in device pixels when that is larger. */
export function backingSize(
  columns: number,
  rows: number,
  m: CellMetrics,
  viewCssW = 0,
  viewCssH = 0,
): { width: number; height: number } {
  return {
    width: Math.max(1, columns * m.cellWDev, Math.floor(viewCssW * m.dpr)),
    height: Math.max(1, rows * m.cellHDev, Math.floor(viewCssH * m.dpr)),
  };
}

/** Grid that fits a CSS-pixel box without clipping a column or row. */
export function fitGrid(cssW: number, cssH: number, m: CellMetrics): { columns: number; rows: number } {
  return {
    columns: Math.floor((cssW * m.dpr) / m.cellWDev),
    rows: Math.floor((cssH * m.dpr) / m.cellHDev),
  };
}

const DEFAULT_FG = '#e2e8f0';

function packedToCss(rgb: Cell['fgRGB']): string | undefined {
  if (rgb === undefined || rgb.length < 3) return undefined;
  const [r, g, b] = rgb.map((c) => Math.max(0, Math.min(255, Math.round(c))));
  return `rgb(${r}, ${g}, ${b})`;
}

function refToCss(color: Cell['fg']): string | undefined {
  if (typeof color === 'string') return color;
  if (color && typeof color === 'object' && 'hex' in color) {
    return String(color.hex);
  }
  return undefined;
}

// Packed RGB channels win over the ColorRef, which stays the fallback.
export function resolveCellColor(
  packed: Cell['fgRGB'],
  ref: Cell['fg'],
  fallback?: string,
): string | undefined {
  return packedToCss(packed) ?? refToCss(ref) ?? fallback;
}

const DEFAULT_METRICS = cellMetrics(1);

function paintRect(ctx: Pick<CanvasRenderingContext2D, 'fillRect'>, r: CellRect): void {
  ctx.fillRect(r.x, r.y, r.w, r.h);
}

function drawForeground(
  ctx: CanvasRenderingContext2D,
  cell: Cell,
  col: number,
  row: number,
  m: CellMetrics,
): void {
  if (cell.empty) return;
  const r = cellRect(col, row, m);
  const fg = resolveCellColor(cell.fgRGB, cell.fg, DEFAULT_FG) ?? DEFAULT_FG;
  if (Boolean(cell.char) && cell.char !== ' ') {
    ctx.fillStyle = fg;
    ctx.fillText(cell.char, r.x, r.y + Math.round(2 * m.dpr));
  }
  if (cell.modifiers?.includes('underline')) {
    ctx.fillStyle = fg;
    const thick = Math.max(1, Math.round(m.dpr));
    ctx.fillRect(r.x, r.y + r.h - 2 * thick, r.w, thick);
  }
}

export function drawSurfaceCell(
  ctx: CanvasRenderingContext2D,
  cell: Cell,
  col: number,
  row: number,
  m: CellMetrics = DEFAULT_METRICS,
): void {
  const bg = resolveCellColor(cell.bgRGB, cell.bg);
  if (bg) {
    ctx.fillStyle = bg;
    paintRect(ctx, cellRect(col, row, m));
  }
  drawForeground(ctx, cell, col, row, m);
}

/** Paint a row's backgrounds as merged runs of equal colour, so no edge is antialiased between cells. */
export function paintRowBackgrounds(
  ctx: CanvasRenderingContext2D,
  surface: Surface,
  row: number,
  m: CellMetrics,
): void {
  let start = 0;
  let runColor: string | undefined;
  const flush = (end: number) => {
    if (runColor !== undefined && end > start) {
      ctx.fillStyle = runColor;
      paintRect(ctx, cellRect(start, row, m, end - start));
    }
  };
  for (let col = 0; col < surface.width; col += 1) {
    const cell = surface.get(col, row);
    const color = resolveCellColor(cell.bgRGB, cell.bg);
    if (color !== runColor) {
      flush(col);
      start = col;
      runColor = color;
    }
  }
  flush(surface.width);
}

function viewportOf(canvas: HTMLCanvasElement): { w: number; h: number } {
  const host = canvas.parentElement;
  return { w: host?.clientWidth || canvas.clientWidth || 0, h: host?.clientHeight || canvas.clientHeight || 0 };
}

/** Size the backing store 1:1 with device pixels and give the canvas the matching CSS box. */
function sizeCanvas(canvas: HTMLCanvasElement, surface: Surface, m: CellMetrics): { width: number; height: number } {
  const view = viewportOf(canvas);
  const { width, height } = backingSize(surface.width, surface.height, m, view.w, view.h);
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  // An explicit CSS box of backing pixels / dpr keeps the mapping 1:1 even when the grid is larger than the viewport.
  canvas.style.width = `${width / m.dpr}px`;
  canvas.style.height = `${height / m.dpr}px`;
  return { width, height };
}

export function renderSurfaceToCanvas(surface: Surface, canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const m = measureCellMetrics(ctx, window.devicePixelRatio || 1);
  const { width, height } = sizeCanvas(canvas, surface, m);
  // Device-pixel space: every rectangle below is an integer, so nothing antialiases.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = PAGE_BG;
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'top';
  ctx.font = fontFor(m.dpr);
  for (let row = 0; row < surface.height; row += 1) paintRowBackgrounds(ctx, surface, row, m);
  for (let row = 0; row < surface.height; row += 1) {
    for (let col = 0; col < surface.width; col += 1) {
      drawForeground(ctx, surface.get(col, row), col, row, m);
    }
  }
}
