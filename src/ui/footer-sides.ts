import { stripAnsi } from '@flyingrobots/bijou';
import { clipToWidth } from '@flyingrobots/bijou-tui';
import { I18N_TEXT_DIRECTION, type I18nDirection } from '../ports/i18n.js';
import { fitLine, visibleLineLength } from './fit-line.js';
import { FOOTER_GAP } from './footer-layout.js';

/** Text laid out on a footer row: what is left of it after clipping, and the cell it starts at. */
export interface FooterPlacedText {
  readonly text: string;
  readonly x: number;
}
export interface FooterSides {
  readonly line: string;
  readonly left: FooterPlacedText;
  readonly right: FooterPlacedText;
}

export interface FooterSidesBounds {
  readonly width: number;
  readonly direction: I18nDirection;
  /** The most cells the right text may take. */
  readonly rightLimit: number;
}

/** Lay two texts out at the ends of a row, mirrored for right-to-left; the right text is placed first. */
export function placeFooterSides(leftSource: string, rightSource: string, bounds: FooterSidesBounds): FooterSides {
  const { width, direction, rightLimit } = bounds;
  // Clipping can break a terminal sequence, which would then take cells, so sequences go first.
  const [left, right] = [stripAnsi(leftSource), stripAnsi(rightSource)];
  const rtl = direction === I18N_TEXT_DIRECTION.Rtl;
  const rightWidth = Math.min(visibleLineLength(right), rightLimit);
  const gap = right.length === 0 ? '' : FOOTER_GAP;
  const leftWidth = Math.max(0, width - rightWidth - gap.length);
  const leftText = clipToWidth(left, leftWidth);
  const rightText = clipToWidth(right, rightWidth);
  if (!rtl) return {
    line: `${fitLine(leftText, leftWidth)}${gap}${rightText}`,
    left: { text: leftText, x: 0 }, right: { text: rightText, x: leftWidth + gap.length },
  };
  const indent = Math.max(0, leftWidth - visibleLineLength(leftText));
  return {
    line: `${fitLine(rightText, rightWidth)}${gap}${' '.repeat(indent)}${leftText}`,
    left: { text: leftText, x: rightWidth + gap.length + indent }, right: { text: rightText, x: 0 },
  };
}
