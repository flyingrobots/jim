import type { KeyMsg } from "@flyingrobots/bijou-tui";
import { CommittedText } from "./committed-text.js";

export const WorkspaceKeys = Object.freeze({
  Backtick: "`",
  One: "1",
  Two: "2",
  Colon: ":",
  Period: ".",
  W: "w",
  A: "a",
  C: "c",
  D: "d",
  Q: "q",
  S: "s",
  B: "b",
  G: "g",
  H: "h",
  J: "j",
  K: "k",
  L: "l",
  M: "m",
  UpperM: "M",
  O: "o",
  R: "r",
  Escape: "escape",
  Tab: "tab",
  Space: "space",
  Backspace: "backspace",
  ArrowLeft: "left",
  ArrowRight: "right",
  ArrowUp: "up",
  ArrowDown: "down",
  PageUp: "pageup",
  PageDown: "pagedown",
  Enter: "enter",
  Return: "return",
  Shift: "shift",
} as const);

export type WorkspaceKey = (typeof WorkspaceKeys)[keyof typeof WorkspaceKeys];

export function isWorkspaceRefreshKey(msg: KeyMsg): boolean {
  return msg.key === WorkspaceKeys.R;
}

export function isWorkspaceBackKey(msg: KeyMsg): boolean {
  return msg.key === WorkspaceKeys.Backspace;
}

export function isWorkspaceDownKey(msg: KeyMsg): boolean {
  return msg.key === WorkspaceKeys.ArrowDown || msg.key === WorkspaceKeys.J;
}

export function isWorkspaceUpKey(msg: KeyMsg): boolean {
  return msg.key === WorkspaceKeys.ArrowUp || msg.key === WorkspaceKeys.K;
}

// Right/l reach this only for files and the `..` row: updateInlineDirectoryKey
// intercepts them on folders.
export function isWorkspaceOpenKey(msg: KeyMsg): boolean {
  return (
    msg.key === WorkspaceKeys.Enter ||
    msg.key === WorkspaceKeys.ArrowRight ||
    msg.key === WorkspaceKeys.L
  );
}

export function isWorkspaceScenePickerCloseKey(msg: KeyMsg): boolean {
  return msg.key === WorkspaceKeys.Escape;
}

export function isWorkspaceScenePickerPreviousKey(msg: KeyMsg): boolean {
  return isWorkspaceUpKey(msg);
}

export function isWorkspaceScenePickerNextKey(msg: KeyMsg): boolean {
  return isWorkspaceDownKey(msg);
}

export function isWorkspaceScenePickerAcceptKey(msg: KeyMsg): boolean {
  return msg.key === WorkspaceKeys.Enter || msg.key === WorkspaceKeys.Return;
}

const SPACE_TEXT = ' ';
const LOWERCASE_A = 'a';
const LOWERCASE_Z = 'z';
const SINGLE_CHARACTER_KEY_LENGTH = 1;

export function keyToText(msg: KeyMsg): string | undefined {
  if (msg.ctrl || msg.alt) {
    return undefined;
  }

  if (msg.key === WorkspaceKeys.Space) {
    return SPACE_TEXT;
  }

  if (!isSingleScalar(msg.key)) {
    return undefined;
  }

  if (msg.shift && msg.key >= LOWERCASE_A && msg.key <= LOWERCASE_Z) {
    return msg.key.toUpperCase();
  }

  return msg.key;
}

function isSingleScalar(key: string): boolean {
  return key.isWellFormed() && Array.from(key).length === SINGLE_CHARACTER_KEY_LENGTH;
}

/** Text fields accept composition and paste. Chord parsers still require a single key. */
export function literalInputText(msg: KeyMsg): string | undefined {
  return msg instanceof CommittedText ? msg.text : keyToText(msg);
}

export function isWorkspaceForceQuitKey(msg: KeyMsg): boolean {
  return msg.ctrl && msg.key === WorkspaceKeys.C;
}
