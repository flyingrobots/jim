import type { HistoryEligibility } from '../ports/echo-history.js';

interface Scope {
  readonly bufferId: string;
  readonly worldlineId: string;
  readonly liveHeadId: string;
}

interface Selection extends Scope {
  readonly receipt: string;
}

interface HistoryRow {
  readonly receipt: string;
  readonly label: string;
  readonly state?: { readonly id: string; readonly label: string };
  readonly action?: string;
  readonly detail?: string;
  readonly inverseOf?: string;
}

interface CoverageEvidence {
  readonly complete: boolean;
  readonly verified: boolean;
  readonly gap: boolean;
}

type Target = HistoryEligibility & { readonly label?: string };

interface ObservedPage extends Scope {
  readonly rows: readonly HistoryRow[];
  readonly exhausted: boolean;
  readonly evidence: readonly CoverageEvidence[];
  readonly undo: Target;
  readonly redo: Target;
}

const Preview = { Ready: 'ready', Pending: 'pending', Unavailable: 'unavailable' } as const;
type Content =
  | { readonly kind: typeof Preview.Ready; readonly text: string }
  | { readonly kind: typeof Preview.Pending | typeof Preview.Unavailable };

export interface HistoryObservation {
  readonly live: Scope & { readonly label: string; readonly text: string };
  readonly selection?: Selection;
  readonly detailOffset?: number;
  readonly page: ObservedPage;
  readonly requestId: number;
  readonly preview?: Content & Selection & { readonly requestId: number; readonly basisHeadId: string };
}

const FIRST = 0;
const ONE = 1;
const SPACE = ' ';
const UNCLASSIFIED = 'Unclassified submission';
const ANSWER = { Known: 'target', Absent: 'confirmed-absent', Blocked: 'obstructed', Unknown: 'unknown' } as const;

function current(a: Scope, b: Scope) {
  return a.liveHeadId === b.liveHeadId && a.bufferId === b.bufferId && a.worldlineId === b.worldlineId;
}

// A real receipt spans 352 hex digits. Number long references by receipt order
// within the frame so swapping the two directions also swaps visible references.
const SHORT_RECEIPT = 11;
function outsideReference(receipt: string, page: ObservedPage) {
  if (receipt.length <= SHORT_RECEIPT) return receipt + ' outside';
  const targets = [page.undo, page.redo].flatMap(target => target.kind === ANSWER.Known ? [target.receipt] : []);
  const rank = targets.sort().indexOf(receipt) + ONE;
  return '@' + rank + ' outside ' + receipt;
}

function eligibility(answer: Target, page: ObservedPage): string {
  switch (answer.kind) {
    case ANSWER.Known: {
      const target = page.rows.find(row => row.receipt === answer.receipt);
      return target?.label ?? (answer.label ? answer.label + ' outside' : outsideReference(answer.receipt, page));
    }
    case ANSWER.Absent: return 'absent';
    case ANSWER.Blocked: return 'blocked ' + answer.reason;
    case ANSWER.Unknown: return 'unknown';
  }
}

function summary(input: HistoryObservation) {
  const { live, page } = input;
  const fresh = current(page, live);
  const outside = fresh && !page.rows.some(row => row.state?.id === live.liveHeadId);
  return [
    'Live ' + live.label + (outside ? ' outside' : ''),
    'Undo ' + (fresh ? eligibility(page.undo, page) : ANSWER.Unknown),
    'Redo ' + (fresh ? eligibility(page.redo, page) : ANSWER.Unknown),
  ];
}

export const MORE_PAGES = 'More pages';

function uncertainty(evidence: readonly CoverageEvidence[]) {
  const facts: string[] = [];
  if (evidence.some(proof => proof.gap)) facts.push('Earlier history missing');
  if (!evidence.length || evidence.some(proof => !proof.verified)) facts.push('Binding unverified');
  if (evidence.some(proof => !proof.complete)) facts.push('Partial coverage');
  return facts;
}

function coverage(page: ObservedPage) {
  const facts = uncertainty(page.evidence);
  if (!page.rows.length) {
    const confirmed = page.exhausted && !facts.length;
    facts.push(confirmed ? 'No retained edits' : 'No edits on this page');
  }
  facts.push('Retained edits only');
  if (!page.exhausted) facts.push(MORE_PAGES);
  return facts;
}

function select(input: HistoryObservation, rows: readonly HistoryRow[]) {
  const { selection, live } = input;
  if (!selection || selection.bufferId !== live.bufferId || selection.worldlineId !== live.worldlineId) return;
  return rows.find(row => row.receipt === selection.receipt);
}

function details(selected: HistoryRow, rows: readonly HistoryRow[]) {
  const lines = [];
  for (const row of rows) {
    if (row.inverseOf === selected.receipt) lines.push('Reversed by ' + row.label);
  }
  if (selected.inverseOf) {
    const source = rows.find(row => row.receipt === selected.inverseOf);
    lines.push('Reverses ' + (source?.label ?? 'outside ' + selected.inverseOf));
  }
  if (selected.detail) lines.push(selected.detail);
  return lines;
}

// Compare one replacement span at grapheme boundaries. Keep the separating space
// with a changed word, so the removed and added strings also show that separator.
function difference(before: string, after: string) {
  if (before === after) return ['Identical text'];
  const segmenter = new Intl.Segmenter('en', { granularity: 'grapheme' });
  const from = Array.from(segmenter.segment(before), item => item.segment);
  const to = Array.from(segmenter.segment(after), item => item.segment);
  let left = FIRST;
  while (left < from.length && from[left] === to[left]) left++;
  let end = from.length;
  let next = to.length;
  while (end > left && next > left && from[end - ONE] === to[next - ONE]) {
    end--;
    next--;
  }
  if (from[left - ONE] === SPACE) left--;
  return ['- ' + from.slice(left, end).join(''), '+ ' + to.slice(left, next).join('')];
}

function previewLines(input: HistoryObservation, selected?: HistoryRow) {
  if (!selected?.state) return ['Preview unavailable'];
  const { preview, live, requestId } = input;
  if (!preview) return ['Preview pending'];
  if (!current(preview, live) || preview.requestId !== requestId ||
    preview.basisHeadId !== selected.state.id || preview.receipt !== selected.receipt) return ['Preview stale'];
  if (preview.kind !== Preview.Ready) return ['Preview ' + preview.kind];
  return ['Preview ' + selected.state.label, preview.text, ...difference(live.text, preview.text)];
}

function rowLabel(row: HistoryRow, selected?: HistoryRow) {
  const marker = row === selected ? '> ' : '  ';
  const state = row.state ? SPACE + row.state.label : '';
  return marker + row.label + state + SPACE + (row.action ?? UNCLASSIFIED);
}

export function historyView(input: HistoryObservation) {
  const fresh = current(input.page, input.live);
  const rows = fresh ? input.page.rows : [];
  const selected = select(input, rows);
  const status = fresh ? 'Selection lost' : 'Selection unverified';
  const missing = input.selection ? status : 'No selection';
  return {
    selected,
    detailOffset: Math.max(FIRST, input.detailOffset ?? FIRST),
    summary: summary(input),
    coverage: fresh ? coverage(input.page) : ['History stale'],
    inspection: selected ? 'Inspecting ' + selected.label : missing,
    details: selected ? details(selected, rows) : [],
    preview: previewLines(input, selected),
    labels: rows.map(row => rowLabel(row, selected)),
    index: rows.findIndex(row => row === selected),
  };
}
