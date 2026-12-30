import type { Surface } from '@flyingrobots/bijou';
import type { FooterTextSpan } from '../app/workspace/footer-observation.js';
import type { FooterPlacedText } from './footer-sides.js';
import type { JeditStyleToken } from './jedit-theme.js';
import { visibleLineLength } from './fit-line.js';
export interface FooterCellRange { readonly row: number; readonly x: number; readonly width: number }
function applyFooterRange(surface: Surface, range: FooterCellRange, token: JeditStyleToken): void {
  for (let x = range.x; x < Math.min(surface.width, range.x + range.width); x += 1) {
    const cell = surface.get(x, range.row);
    surface.set(x, range.row, { ...cell, fg: token.fg, fgRGB: token.fgRGB, bg: token.bg, bgRGB: token.bgRGB,
      modifiers: token.modifiers == null ? undefined : [...token.modifiers], empty: false });
  }
}
/** Style spans of a text where the layout placed it inside `range`; clipped cells are left alone. */
export function emphasizeFooterSpans(
  surface: Surface, range: FooterCellRange, placed: FooterPlacedText, spans: readonly FooterTextSpan[], token: JeditStyleToken,
): void {
  for (const { start, end } of spans) {
    const from = placed.x + visibleLineLength(placed.text.slice(0, start));
    const to = Math.min(range.width, placed.x + visibleLineLength(placed.text.slice(0, end)));
    applyFooterRange(surface, { row: range.row, x: range.x + from, width: to - from }, token);
  }
}
