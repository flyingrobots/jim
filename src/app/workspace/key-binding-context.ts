import type { FooterPreferencesPort } from '../../ports/footer-preferences.js';
import type { Cmd } from '@flyingrobots/bijou-tui';
import type { EditorFilePort } from '../../ports/editor-file.js';
import type { FileSystemPort } from '../../ports/file-system.js';
import type { GraftDiagnosticsPort } from '../../ports/graft-diagnostics.js';
import type { GraftSessionPort } from '../../ports/graft-session.js';
import type { SourceHighlighter } from '../../ports/source-highlighter.js';
import type { CreateDrawerAnimationCmd } from './drawer.js';
import type { WorkspaceMsg } from './msg.js';
import type { ProductionTextSession } from './production-text-session.js';
import type { JimSettingsPort } from '../../ports/jim-settings.js';
import type { EchoReceiptLogPort } from '../../ports/echo-receipt-log.js';
import type { PlatformLinkOpenerPort } from '../../ports/platform-link-opener.js';

export type CreateStartupFileDrawerAnimationCmd = (
  from: number,
  to: number,
) => Cmd<WorkspaceMsg>[];

export interface UpdateFromKeyDeps {
  readonly footerPreferences?: FooterPreferencesPort;
  readonly jimSettings?: JimSettingsPort;
  readonly fileSystem: FileSystemPort;
  readonly editorFile: EditorFilePort;
  readonly sourceHighlighter: SourceHighlighter;
  readonly graftDiagnostics: GraftDiagnosticsPort;
  readonly graftSession: GraftSessionPort;
  readonly productionTextSession: ProductionTextSession;
  readonly receiptLog?: EchoReceiptLogPort;
  readonly linkOpener?: PlatformLinkOpenerPort;
}

export interface WorkspaceKeyBindingContext {
  readonly nowMs: () => number;
  readonly createDrawerAnimationCmd: CreateDrawerAnimationCmd;
  readonly createStartupFileDrawerAnimationCmd: CreateStartupFileDrawerAnimationCmd;
  readonly createNotificationTickCmd: () => Cmd<WorkspaceMsg>;
  readonly deps: UpdateFromKeyDeps;
}
