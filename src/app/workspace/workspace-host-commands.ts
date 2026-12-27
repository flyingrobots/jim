import type { Cmd } from '@flyingrobots/bijou-tui';
import { JIM_LINKS } from '../../domain/jim-links.js';
import { makeByteOffset, makeTextByteRange } from '../../domain/graph-rope-coordinates.js';
import { EchoReceiptLogEntryKinds, EchoRefusalIssuers, type EchoReceiptLogEntry } from '../../ports/echo-receipt-log.js';
import type { I18nPort } from '../../ports/i18n.js';
import { closeWorkspaceCommandLine, invalidateWorkspaceCommandLine } from './command-line.js';
import type { WorkspaceKeyBindingContext } from './key-binding-context.js';
import type { WorkspaceModel } from './model.js';
import { WorkspaceMessageTypes, type WorkspaceMsg } from './msg.js';
import {
  ProductionTextSessionOutcomeKinds,
  type ProductionTextSession,
  type ProductionTextWindowOutcome,
} from './production-text-session.js';
import { WorkspaceBufferCausalDurabilityKinds } from './workspace-buffer-durability.js';
import { workspaceCommandHelpLines, workspaceCommandHelpTitle } from './workspace-command-catalog.js';
import { WorkspaceCommandNames } from './workspace-command-names.js';
import { WorkspaceTextAuthorityKinds } from './workspace-text-authority.js';
import { showWorkspaceReport, type WorkspaceReport } from './workspace-report-panel.js';
import {
  WORKSPACE_INLINE_PANEL_TONE,
  workspaceInlinePanelAnchorFromEditor,
} from './workspace-why-range.js';
import type { EditorState } from './editor/model.js';

type CommandResult = [WorkspaceModel, Cmd<WorkspaceMsg>[]];

const HOST_COMMAND_NAMES: ReadonlySet<string> = new Set([
  WorkspaceCommandNames.About,
  WorkspaceCommandNames.Docs,
  WorkspaceCommandNames.Github,
  WorkspaceCommandNames.Receipts,
  WorkspaceCommandNames.TryStale,
  WorkspaceCommandNames.TryUnknown,
]);
const KEYS = Object.freeze({
  DocsTitle: 'hostCommand.docs_title',
  GithubTitle: 'hostCommand.github_title',
  AboutTitle: 'hostCommand.about_title',
  AboutTagline: 'hostCommand.about_tagline',
  AboutStageEcho: 'hostCommand.about_stage_echo',
  AboutStagePreview: 'hostCommand.about_stage_preview',
  AboutDocs: 'hostCommand.about_docs',
  AboutGithub: 'hostCommand.about_github',
  ReceiptsTitle: 'hostCommand.receipts_title',
  ReceiptsEmpty: 'hostCommand.receipts_empty',
  ReceiptsApplied: 'hostCommand.receipts_applied',
  ReceiptsRefused: 'hostCommand.receipts_refused',
  IssuerEcho: 'hostCommand.issuer_echo',
  IssuerHost: 'hostCommand.issuer_host',
  ReceiptsEarlier: 'hostCommand.receipts_earlier',
  NoAuthority: 'hostCommand.no_authority',
  ProbeStaleTitle: 'hostCommand.probe_stale_title',
  ProbeUnknownTitle: 'hostCommand.probe_unknown_title',
  ProbeNoOldHead: 'hostCommand.probe_no_old_head',
  ProbeRefused: 'hostCommand.probe_refused',
  ProbeAnswered: 'hostCommand.probe_answered',
  ProbeRefusedUnknown: 'hostCommand.probe_refused_unknown',
  ProbeAnsweredUnknown: 'hostCommand.probe_answered_unknown',
} as const);
/** The most receipts the panel lists, newest first; the rest are counted. */
const RECEIPTS_SHOWN = 6;
const PROBE_WINDOW_BYTES = 1;
const PROBE_WINDOW_START = 0;
const LINE_SEPARATOR = '\n';
/** The argument that lists whole receipt ids instead of shortened ones. */
export const RECEIPTS_FULL_ARGUMENT = 'full';
const ReceiptDetails = Object.freeze({ Short: 'short', Full: 'full' } as const);
type ReceiptDetail = typeof ReceiptDetails[keyof typeof ReceiptDetails];
const DIGEST_HEAD_CHARS = 7;
const DIGEST_TAIL_CHARS = 6;
const ELLIPSIS = '\u2026';
const WEB_TICK = /^(?:echo|web)-tick-(\d+)$/;
const NATIVE_TICK = /^[a-f0-9]+:(\d+):[a-f0-9]+$/;
const RECEIPT_INDEX = /^full ([1-9]\d*)$/;

export function dispatchHelpCommand(
  model: WorkspaceModel,
  argument: string,
  context: WorkspaceKeyBindingContext,
): CommandResult {
  const commandName = argument.length === 0 ? undefined : argument;
  return showWorkspaceReport(model, {
    title: workspaceCommandHelpTitle(commandName),
    message: workspaceCommandHelpLines(commandName).join(LINE_SEPARATOR),
    tone: WORKSPACE_INLINE_PANEL_TONE.Info,
  }, context);
}

/** A host command takes no argument, except `:receipts full [N]`. */
export function hostCommandAcceptsArgument(name: string, argument: string): boolean {
  if (argument.length === 0) return true;
  if (name !== WorkspaceCommandNames.Receipts) return false;
  return argument === RECEIPTS_FULL_ARGUMENT || receiptIndex(argument) !== undefined;
}

export function isWorkspaceHostCommand(name: string): boolean {
  return HOST_COMMAND_NAMES.has(name);
}

export function dispatchWorkspaceHostCommand(
  model: WorkspaceModel,
  name: string,
  context: WorkspaceKeyBindingContext,
  argument = '',
): CommandResult {
  const t = model.i18n;
  switch (name) {
    case WorkspaceCommandNames.Docs:
      return showLink(model, context, JIM_LINKS.Docs, t.t(KEYS.DocsTitle));
    case WorkspaceCommandNames.Github:
      return showLink(model, context, JIM_LINKS.GitHub, t.t(KEYS.GithubTitle));
    case WorkspaceCommandNames.About:
      return showWorkspaceReport(model, aboutReport(model), context);
    case WorkspaceCommandNames.Receipts: {
      const report = receiptsReport(model, context, argument);
      return report ? showWorkspaceReport(model, report, context) : [invalidateWorkspaceCommandLine(model), []];
    }
    case WorkspaceCommandNames.TryStale:
      return dispatchProbe(model, context, ProbeKinds.Stale);
    default:
      return dispatchProbe(model, context, ProbeKinds.Unknown);
  }
}

function showLink(
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
  url: string,
  title: string,
): CommandResult {
  context.deps.linkOpener?.open(url);
  return showWorkspaceReport(model, { title, message: url, tone: WORKSPACE_INLINE_PANEL_TONE.Info }, context);
}

function aboutReport(model: WorkspaceModel): WorkspaceReport {
  const t = model.i18n;
  const echo = model.echoBacked === true;
  const lines = [
    ...(echo ? [t.t(KEYS.AboutTagline)] : []),
    t.t(echo ? KEYS.AboutStageEcho : KEYS.AboutStagePreview),
    t.t(KEYS.AboutDocs, { url: JIM_LINKS.Docs }),
    t.t(KEYS.AboutGithub, { url: JIM_LINKS.GitHub }),
  ];
  return { title: t.t(KEYS.AboutTitle), message: lines.join(LINE_SEPARATOR), tone: WORKSPACE_INLINE_PANEL_TONE.Info };
}

function receiptIndex(argument: string): number | undefined {
  const index = Number(RECEIPT_INDEX.exec(argument)?.[1]);
  return Number.isSafeInteger(index) ? index : undefined;
}

function receiptsReport(model: WorkspaceModel, context: WorkspaceKeyBindingContext, argument: string): WorkspaceReport | undefined {
  const t = model.i18n;
  const title = t.t(KEYS.ReceiptsTitle);
  const log = context.deps.receiptLog;
  if (log === undefined) {
    return { title, message: t.t(KEYS.NoAuthority), tone: WORKSPACE_INLINE_PANEL_TONE.Warning };
  }
  const entries = log.entries();
  const index = receiptIndex(argument);
  if (index !== undefined) {
    const entry = entries.at(-index);
    if (!entry) return undefined;
    return { title, message: receiptLine(t, entry, ReceiptDetails.Full), tone: WORKSPACE_INLINE_PANEL_TONE.Info };
  }
  if (entries.length === 0) {
    return { title, message: t.t(KEYS.ReceiptsEmpty), tone: WORKSPACE_INLINE_PANEL_TONE.Info };
  }
  const detail = argument === RECEIPTS_FULL_ARGUMENT ? ReceiptDetails.Full : ReceiptDetails.Short;
  const shown = entries.slice(-RECEIPTS_SHOWN).reverse().map((entry) => receiptLine(t, entry, detail));
  const hidden = entries.length - shown.length;
  const lines = hidden > 0 ? [...shown, t.t(KEYS.ReceiptsEarlier, { count: hidden })] : shown;
  return { title, message: lines.join(LINE_SEPARATOR), tone: WORKSPACE_INLINE_PANEL_TONE.Info };
}

function receiptLine(t: I18nPort, entry: EchoReceiptLogEntry, detail: ReceiptDetail): string {
  if (entry.kind === EchoReceiptLogEntryKinds.Applied) {
    const receipt = detail === ReceiptDetails.Full ? entry.receiptId : shortDigest(entry.receiptId);
    return t.t(KEYS.ReceiptsApplied, { tick: tickNumber(entry.admittedTickId, detail), receiptId: receipt });
  }
  const issuer = entry.issuer === EchoRefusalIssuers.Host ? KEYS.IssuerHost : KEYS.IssuerEcho;
  return t.t(KEYS.ReceiptsRefused, { code: entry.code, issuer: t.t(issuer) });
}

function shortDigest(id: string): string {
  return id.length <= DIGEST_HEAD_CHARS + DIGEST_TAIL_CHARS + 1
    ? id
    : `${id.slice(0, DIGEST_HEAD_CHARS)}${ELLIPSIS}${id.slice(-DIGEST_TAIL_CHARS)}`;
}

function tickNumber(tickId: string, detail: ReceiptDetail): string {
  if (detail === ReceiptDetails.Full) return tickId;
  return NATIVE_TICK.exec(tickId)?.[1] ?? WEB_TICK.exec(tickId)?.[1] ?? shortDigest(tickId);
}

const ProbeKinds = Object.freeze({ Stale: 'stale', Unknown: 'unknown' } as const);
type ProbeKind = typeof ProbeKinds[keyof typeof ProbeKinds];

function dispatchProbe(
  model: WorkspaceModel,
  context: WorkspaceKeyBindingContext,
  kind: ProbeKind,
): CommandResult {
  const t = model.i18n;
  const title = t.t(kind === ProbeKinds.Stale ? KEYS.ProbeStaleTitle : KEYS.ProbeUnknownTitle);
  const warn = (key: string): CommandResult => showWorkspaceReport(
    model,
    { title, message: t.t(key), tone: WORKSPACE_INLINE_PANEL_TONE.Warning },
    context,
  );
  const authority = model.textAuthority;
  const session = context.deps.productionTextSession;
  if (!canProbe(model, context, kind) || authority.kind !== WorkspaceTextAuthorityKinds.Opened || model.editor == null) {
    return warn(KEYS.NoAuthority);
  }
  const head = kind === ProbeKinds.Stale ? earlierHead(model) : undefined;
  if (kind === ProbeKinds.Stale && head === undefined) return warn(KEYS.ProbeNoOldHead);
  const request = { session, i18n: t, title, kind, bufferId: authority.bufferId, head, editor: model.editor, atMs: context.nowMs() };
  return [{ ...closeWorkspaceCommandLine(model), inlinePanel: undefined }, [probeCmd(request)]];
}

function canProbe(model: WorkspaceModel, context: WorkspaceKeyBindingContext, kind: ProbeKind): boolean {
  const opened = model.textAuthority.kind === WorkspaceTextAuthorityKinds.Opened && model.editor != null;
  const supported = kind === ProbeKinds.Stale || context.deps.productionTextSession.observeUnheldHead !== undefined;
  return opened && supported && context.deps.receiptLog !== undefined;
}

/** The head the buffer was imported at, when the buffer has since moved on from it. */
function earlierHead(model: WorkspaceModel): string | undefined {
  const durability = model.textAuthority.kind === WorkspaceTextAuthorityKinds.Opened
    ? model.textAuthority.durability
    : undefined;
  const imported = durability?.importBasisHeadId;
  const causal = durability?.causal;
  const current = causal?.kind === WorkspaceBufferCausalDurabilityKinds.Admitted ? causal.headId : undefined;
  return imported !== undefined && current !== undefined && imported !== current ? imported : undefined;
}

interface ProbeRequest {
  readonly session: ProductionTextSession;
  readonly i18n: I18nPort;
  readonly title: string;
  readonly kind: ProbeKind;
  readonly bufferId: string;
  /** The earlier head to replay; set exactly for a stale probe. */
  readonly head: string | undefined;
  readonly editor: EditorState;
  readonly atMs: number;
}

/** Reads one byte at a head through the same observe path the editor uses. */
function probeCmd(request: ProbeRequest): Cmd<WorkspaceMsg> {
  const anchor = workspaceInlinePanelAnchorFromEditor(request.editor);
  return async () => {
    const outcome = await probeOutcome(request);
    const answered = outcome?.kind === ProductionTextSessionOutcomeKinds.Observed;
    return {
      type: WorkspaceMessageTypes.InlineReportResult,
      bufferId: request.bufferId,
      report: {
        title: request.title,
        message: probeMessage(request, outcome),
        tone: answered ? WORKSPACE_INLINE_PANEL_TONE.Info : WORKSPACE_INLINE_PANEL_TONE.Warning,
      },
      anchor,
      atMs: request.atMs,
    };
  };
}

function probeMessage(request: ProbeRequest, outcome: ProductionTextWindowOutcome | undefined): string {
  const answered = outcome?.kind === ProductionTextSessionOutcomeKinds.Observed;
  const refusal = outcome?.kind === ProductionTextSessionOutcomeKinds.Obstructed
    ? outcome.obstruction.issue.message
    : '';
  const values = { head: request.head ?? '', message: refusal };
  if (request.kind === ProbeKinds.Unknown) {
    return request.i18n.t(answered ? KEYS.ProbeAnsweredUnknown : KEYS.ProbeRefusedUnknown, values);
  }
  return request.i18n.t(answered ? KEYS.ProbeAnswered : KEYS.ProbeRefused, values);
}

function probeOutcome(request: ProbeRequest): Promise<ProductionTextWindowOutcome | undefined> {
  if (request.kind === ProbeKinds.Unknown) {
    return request.session.observeUnheldHead?.({ bufferId: request.bufferId, atMs: request.atMs }) ?? Promise.resolve(undefined);
  }
  const start = makeByteOffset(PROBE_WINDOW_START);
  const end = makeByteOffset(PROBE_WINDOW_BYTES);
  const range = start.ok && end.ok ? makeTextByteRange(start.value, end.value) : undefined;
  return range?.ok === true && request.head !== undefined
    ? request.session.observeWindow({
        bufferId: request.bufferId,
        basisHeadId: request.head,
        byteRange: range.value,
        aperture: {
          cursorLine: PROBE_WINDOW_START,
          viewportLineCount: PROBE_WINDOW_BYTES,
          beforeLines: PROBE_WINDOW_START,
          afterLines: PROBE_WINDOW_START,
          maxBytes: PROBE_WINDOW_BYTES,
        },
        atMs: request.atMs,
      })
    : Promise.resolve(undefined);
}
