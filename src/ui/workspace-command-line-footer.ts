import { createSurface, stringToSurface, type Surface } from "@flyingrobots/bijou";
import { clipToWidth } from "@flyingrobots/bijou-tui";
import { I18N_TEXT_DIRECTION, type I18nPort } from "../ports/i18n.js";
import { JEDIT_TEXT_MODIFIER, type JeditStyleToken } from "./jedit-theme.js";
import { leftmostVisibleOffset, sourceCellOffset, sourceCells } from "./source-cells.js";
import { visibleLineLength } from "./fit-line.js";
import {
  fillSurface,
  fitLine,
} from "./workspace-footer-surface-utils.js";

const COMMAND_LINE_INVALID_KIND = "invalid";
const COMMAND_LINE_INVALID_MESSAGE_KEY = "footer.command.invalid";
const COMMAND_LINE_HINT_TAB_ACCEPT_KEY = "footer.command.hints.tab_accept";
const COMMAND_LINE_HINT_ENTER_RUN_KEY = "footer.command.hints.enter_run";
const COMMAND_LINE_HINT_ESC_CANCEL_KEY = "footer.command.hints.esc_cancel";
const COMMAND_LINE_PREFIX = ":";
const COMMAND_LINE_INVALID_SEPARATOR = "  ";
const FOOTER_HINT_SEPARATOR = " · ";
const FOOTER_LINE_HEIGHT = 1;
const FOOTER_ORIGIN = 0;
const FOOTER_PRIMARY_ROW = 0;
const FOOTER_ROWS = 2;
const FOOTER_SECONDARY_ROW = 1;
const MIN_FOOTER_CONTENT_WIDTH = 1;

interface CommandLineDispatchPosture {
  readonly kind: string;
  readonly input: string;
}

export interface WorkspaceCommandLineFooterState {
  readonly active: boolean;
  readonly cursorIndex: number;
  readonly input: string;
  readonly dispatchPosture?: CommandLineDispatchPosture;
}

export interface WorkspaceCommandLineFooterRenderState {
  readonly i18n: I18nPort;
  readonly commandLine: WorkspaceCommandLineFooterState;
  readonly contextLine: string;
  readonly commandLineError?: JeditStyleToken;
}

interface FooterLine {
  readonly surface: Surface;
  readonly x: number;
}

interface FooterStyleRange {
  readonly start: number;
  readonly end: number;
  readonly token: JeditStyleToken;
}

export function renderWorkspaceCommandLineFooter(
  state: WorkspaceCommandLineFooterRenderState,
  width: number,
  background: JeditStyleToken,
): Surface {
  const surface = createSurface(width, FOOTER_ROWS);
  fillSurface(surface, background);
  if (width <= FOOTER_ORIGIN) {
    return surface;
  }

  const primary = commandLinePrimaryLine(state, width, background);
  const secondary = footerLineSurface(
    state.contextLine,
    MIN_FOOTER_CONTENT_WIDTH,
    width,
    background,
    state.i18n.direction,
  );
  surface.blit(primary.surface, primary.x, FOOTER_PRIMARY_ROW);
  surface.blit(secondary.surface, secondary.x, FOOTER_SECONDARY_ROW);
  return surface;
}

export function workspaceCommandLineFooterHintLine(i18n: I18nPort): string {
  return `[${[
    i18n.t(COMMAND_LINE_HINT_TAB_ACCEPT_KEY),
    i18n.t(COMMAND_LINE_HINT_ENTER_RUN_KEY),
    i18n.t(COMMAND_LINE_HINT_ESC_CANCEL_KEY),
  ].join(FOOTER_HINT_SEPARATOR)}]`;
}

function commandLinePrimaryLine(
  state: WorkspaceCommandLineFooterRenderState,
  width: number,
  background: JeditStyleToken,
): FooterLine {
  const { input, cursorIndex } = state.commandLine;
  const prefix = width > MIN_FOOTER_CONTENT_WIDTH ? COMMAND_LINE_PREFIX : "";
  const capacity = width - prefix.length;
  const cursor = Math.min(input.length, Math.max(FOOTER_ORIGIN, cursorIndex));
  const start = leftmostVisibleOffset(input, cursor, capacity);
  const column = prefix.length + sourceCellOffset(input, start, cursor);
  const cells = Array.from(sourceCells(input, start, capacity));
  const text = prefix + cells.filter(cell => cell.start < input.length).map(cell => cell.char).join("");
  const invalid = commandLineInvalid(state);
  const message = invalid ? state.i18n.t(COMMAND_LINE_INVALID_MESSAGE_KEY) : "";
  const line = footerLineSurface(
    invalid ? text + COMMAND_LINE_INVALID_SEPARATOR + message : text,
    column + MIN_FOOTER_CONTENT_WIDTH,
    width,
    background,
    state.i18n.direction,
  );
  if (invalid) {
    const end = visibleLineLength(text);
    const messageStart = end + COMMAND_LINE_INVALID_SEPARATOR.length;
    applyStyleRange(line.surface, { start: prefix.length, end, token: state.commandLineError ?? background });
    applyStyleRange(line.surface, { start: messageStart, end: line.surface.width, token: invalidMessageToken(background) });
  }
  const cell = line.surface.get(column, FOOTER_ORIGIN);
  line.surface.set(column, FOOTER_ORIGIN, {
    ...cell, modifiers: [...(cell.modifiers ?? []), JEDIT_TEXT_MODIFIER.Underline],
  });
  return line;
}

function invalidMessageToken(background: JeditStyleToken): JeditStyleToken {
  return {
    ...background,
    modifiers: [JEDIT_TEXT_MODIFIER.Dim],
  };
}

function commandLineInvalid(
  state: WorkspaceCommandLineFooterRenderState,
): boolean {
  return state.commandLine.dispatchPosture?.kind === COMMAND_LINE_INVALID_KIND;
}

function footerLineSurface(
  text: string,
  minimumWidth: number,
  width: number,
  background: JeditStyleToken,
  direction: I18nPort["direction"],
): FooterLine {
  const content = footerLineContent(text, width);
  const contentWidth = Math.max(
    minimumWidth,
    Math.min(width, visibleLineLength(content)),
  );
  const lineSurface = stringToSurface(
    fitLine(content, contentWidth),
    contentWidth,
    FOOTER_LINE_HEIGHT,
  );
  for (let x = FOOTER_ORIGIN; x < contentWidth; x += 1) {
    const cell = lineSurface.get(x, FOOTER_ORIGIN);
    lineSurface.set(x, FOOTER_ORIGIN, { ...cell, bg: background.bg, bgRGB: background.bgRGB, empty: false });
  }

  return {
    surface: lineSurface,
    x: direction === I18N_TEXT_DIRECTION.Rtl
      ? width - lineSurface.width
      : FOOTER_ORIGIN,
  };
}

function applyStyleRange(surface: Surface, range: FooterStyleRange): void {
  for (let x = range.start; x < Math.min(range.end, surface.width); x += 1) {
    if (x >= FOOTER_ORIGIN) {
      const cell = surface.get(x, FOOTER_ORIGIN);
      surface.set(x, FOOTER_ORIGIN, {
        ...cell,
        fg: range.token.fg ?? cell.fg,
        fgRGB: range.token.fgRGB ?? cell.fgRGB,
        bg: range.token.bg ?? cell.bg,
        bgRGB: range.token.bgRGB ?? cell.bgRGB,
        modifiers:
          range.token.modifiers == null
            ? cell.modifiers
            : [...range.token.modifiers],
      });
    }
  }
}

function footerLineContent(text: string, width: number): string {
  const clipped = clipToWidth(text, width).trimEnd();
  return clipped.length > 0 ? clipped : " ";
}
