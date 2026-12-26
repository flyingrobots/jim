import { sourceLanguageForPath } from '../../domain/source-language.js';
import type { WorkspaceModel } from './model.js';
import { WorkspaceTextAuthorityKinds } from './workspace-text-authority.js';

const KEYS = Object.freeze({
  Wordmark: 'footer.status.wordmark',
  BadgeEcho: 'footer.status.badge_echo',
  BadgePreview: 'footer.status.badge_preview',
  Position: 'footer.status.position',
  Encoding: 'footer.status.encoding',
  LanguagePlain: 'footer.status.language_plain',
  AuthorityLocal: 'footer.status.authority_local',
  AuthorityEcho: 'footer.status.authority_echo',
  AuthorityEchoTick: 'footer.status.authority_echo_tick',
} as const);
const ONE_BASED = 1;

/**
 * The status segments every Jim shows, native and web: the wordmark, the authority
 * badge, the cursor position, the encoding, the language and the authority
 * state. Position, encoding and language need an open file.
 */
export function footerStatusSegments(model: WorkspaceModel): readonly string[] {
  const t = model.i18n;
  const echo = model.echoBacked === true;
  const editor = model.editor;
  return [
    t.t(KEYS.Wordmark),
    t.t(echo ? KEYS.BadgeEcho : KEYS.BadgePreview),
    ...(editor == null ? [] : [
      t.t(KEYS.Position, { line: editor.cursorRow + ONE_BASED, column: editor.cursorCol + ONE_BASED }),
      t.t(KEYS.Encoding),
      sourceLanguageForPath(editor.path) ?? t.t(KEYS.LanguagePlain),
    ]),
    authorityState(model),
  ];
}

function authorityState(model: WorkspaceModel): string {
  const t = model.i18n;
  if (model.echoBacked !== true) return t.t(KEYS.AuthorityLocal);
  const authority = model.textAuthority;
  const clock = authority.kind === WorkspaceTextAuthorityKinds.Opened
    ? authority.cache?.materialization.authorityClockLabel
    : undefined;
  return clock === undefined ? t.t(KEYS.AuthorityEcho) : t.t(KEYS.AuthorityEchoTick, { tick: clock });
}
