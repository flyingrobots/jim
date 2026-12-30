import { renderFooterLayout, type FooterPresentation } from './workspace-footer-presentation.js';
import type { Surface } from '@flyingrobots/bijou';
import { clipToWidth } from '@flyingrobots/bijou-tui';
import { posixBasename as basename } from '../ports/posix-path.js';
import { FileEntryKinds, type FileEntry } from '../ports/file-system.js';
import type { I18nPort } from '../ports/i18n.js';
import type { JeditStyleToken } from './jedit-theme.js';
import { workspaceCommandLineFooterHintLine as commandLineHints } from './workspace-command-line-footer.js';
import type { WorkspaceCommandLineFooterState } from './workspace-command-line-footer.js';

export interface WorkspaceTitleState {
  readonly cwd: string;
  readonly editorPath?: string;
  readonly editorDirty: boolean;
  readonly selectedEntry?: FileEntry;
}

export interface WorkspaceFooterState {
  readonly footerPresentation: FooterPresentation;
  readonly i18n: I18nPort;
  readonly commandLine?: WorkspaceCommandLineFooterState;
  readonly commandLineError?: JeditStyleToken;
}

export function activeWorkspaceTitle(state: WorkspaceTitleState): string {
  if (state.editorPath != null) {
    const mark = state.editorDirty ? ' *' : '';
    return `${basename(state.editorPath)}${mark}`;
  }

  if (state.selectedEntry?.kind === FileEntryKinds.File) {
    return state.selectedEntry.name;
  }

  return displayName(state.cwd);
}

export function centerLine(text: string, width: number): string {
  const clipped = clipToWidth(text, width);
  const visible = [...clipped].length;
  if (visible >= width) {
    return clipped;
  }

  const left = Math.floor((width - visible) / 2);
  const right = width - visible - left;
  return `${' '.repeat(left)}${clipped}${' '.repeat(right)}`;
}

export function renderWorkspaceFooter(state: WorkspaceFooterState, width: number, background: JeditStyleToken): Surface {
  return renderFooterLayout({
    presentation: state.footerPresentation, width, background,
    command: state.commandLine?.active ? {
      i18n: state.i18n, commandLine: state.commandLine, contextLine: commandLineHints(state.i18n), commandLineError: state.commandLineError,
    } : undefined,
  });
}

function displayName(path: string): string {
  const name = basename(path);
  return name.length > 0 ? name : path;
}

export { workspaceFooterPresentation } from './workspace-footer-presentation.js';
