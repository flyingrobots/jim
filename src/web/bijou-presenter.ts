import { isPackedSurface, type Surface } from '@flyingrobots/bijou';
import { createCanvas2dPresenter, type Canvas2dContextLike, type Canvas2dElementLike } from '@flyingrobots/bijou-web';
import { CELL_W, CELL_H, FONT_STACK, FONT_SIZE_PX, PAGE_BG, renderSurfaceToCanvas } from './canvas-presenter.js';

function wrapContext2d(ctx: CanvasRenderingContext2D): Canvas2dContextLike {
  return {
    get fillStyle() { return typeof ctx.fillStyle === 'string' ? ctx.fillStyle : '#000'; },
    set fillStyle(v: string) { ctx.fillStyle = v; },
    get strokeStyle() { return typeof ctx.strokeStyle === 'string' ? ctx.strokeStyle : '#000'; },
    set strokeStyle(v: string) { ctx.strokeStyle = v; },
    get font() { return ctx.font; },
    set font(v: string) { ctx.font = v; },
    get textBaseline() { return ctx.textBaseline; },
    set textBaseline(v: string) {
      if (v === 'top' || v === 'middle' || v === 'bottom') ctx.textBaseline = v;
    },
    get globalAlpha() { return ctx.globalAlpha; },
    set globalAlpha(v: number) { ctx.globalAlpha = v; },
    get lineWidth() { return ctx.lineWidth; },
    set lineWidth(v: number) { ctx.lineWidth = v; },
    setTransform: (...args: Parameters<Canvas2dContextLike['setTransform']>) => ctx.setTransform(...args),
    fillRect: (x, y, w, h) => ctx.fillRect(x, y, w, h),
    fillText: (t, x, y) => ctx.fillText(t, x, y),
    beginPath: () => ctx.beginPath(),
    moveTo: (x, y) => ctx.moveTo(x, y),
    lineTo: (x, y) => ctx.lineTo(x, y),
    stroke: () => ctx.stroke(),
  };
}

function wrapCanvasElement(canvas: HTMLCanvasElement): Canvas2dElementLike {
  return {
    get width() { return canvas.width; },
    set width(v: number) { canvas.width = v; },
    get height() { return canvas.height; },
    set height(v: number) { canvas.height = v; },
    getContext(type: '2d') {
      const ctx = canvas.getContext(type);
      return ctx ? wrapContext2d(ctx) : null;
    },
  };
}

// Bijou applies the DPR transform on resize. Cover the CSS box beyond the last whole cell.
function paintBackground(canvas: HTMLCanvasElement, cssWidth: number, cssHeight: number) {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = PAGE_BG;
  ctx.fillRect(0, 0, cssWidth, cssHeight);
}

export function createBrowserPresenter(canvas: HTMLCanvasElement) {
  const create = createCanvas2dPresenter({
    cellWidth: CELL_W, cellHeight: CELL_H, fontFamily: FONT_STACK, fontSize: FONT_SIZE_PX, defaultBg: PAGE_BG,
  });
  const presenter = create(wrapCanvasElement(canvas), { backend: 'canvas2d', signal: { aborted: false } });
  if (presenter instanceof Promise) throw new TypeError('Jim requires a synchronous Canvas2D presenter');
  let size = { cssWidth: 0, cssHeight: 0, dpr: 0 };
  return {
    paint(surface: Surface) {
      if (!isPackedSurface(surface)) {
        size.dpr = 0;
        return renderSurfaceToCanvas(surface, canvas);
      }
      const cssWidth = Math.max(surface.width * CELL_W, canvas.parentElement?.clientWidth ?? 0);
      const cssHeight = Math.max(surface.height * CELL_H, canvas.parentElement?.clientHeight ?? 0);
      const dpr = window.devicePixelRatio || 1;
      if (size.cssWidth !== cssWidth || size.cssHeight !== cssHeight || size.dpr !== dpr) {
        size = { cssWidth, cssHeight, dpr };
        canvas.style.width = `${cssWidth}px`;
        canvas.style.height = `${cssHeight}px`;
        presenter.resize(size);
      }
      paintBackground(canvas, cssWidth, cssHeight);
      // Jim exposes only the current surface. A full refresh needs no retained previous frame.
      presenter.present(surface, surface, { forceFullRefresh: true });
    },
    dispose: () => presenter.dispose(),
  };
}
