import type { Surface } from '@flyingrobots/bijou';
import type { JeditStyleToken } from './jedit-theme.js';

const SURFACE_FILL_CHAR = ' ';

export { fitLine } from './fit-line.js';

export function fillSurface(surface: Surface, token: JeditStyleToken): void {
  surface.fill({
    char: SURFACE_FILL_CHAR,
    bg: token.bg,
    bgRGB: token.bgRGB,
    empty: false,
  });
}
