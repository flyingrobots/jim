import { isUtf8 } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

export const LEAF_BYTES = 4096;
export const OBSTRUCTED = 'obstructed';
const OPEN = 'open';
const KEY = 'key';
const PROJECTION = 'projection';
const FIRST_REQUEST = 1;
const MIN_REPEAT_SEQUENCE = 2;
const Counter = z.int().nonnegative();
const Digest = z.string().regex(/^[0-9a-f]{64}$/u);
const Text = z.string().refine(value => value.isWellFormed() && Buffer.byteLength(value) <= LEAF_BYTES);
const Offset = Counter.max(LEAF_BYTES);
const Interval = { start: Offset, end: Offset };
function separated(start: number, end: number, second: z.infer<typeof Second>): boolean {
  return start < end && end < second.start && second.start < second.end;
}

const Second = z.strictObject(Interval);
const Edit = z.strictObject({
  priorHead: Digest, head: Digest, start: Offset, priorEnd: Offset, resultEnd: Offset,
  second: Second.optional(),
}).refine(span => {
  if (span.priorHead === span.head) return false;
  const second = span.second;
  if (!second) return span.start === 0 && span.priorEnd === 1 && span.resultEnd <= span.priorEnd;
  return span.priorEnd === span.resultEnd && separated(span.start, span.resultEnd, second);
});
const RepeatSource = z.strictObject({ attempt: Digest, receipt: Digest, head: Digest });
const Terminal = z.strictObject({
  attempt: Digest,
  release: Digest,
  reading: Digest,
  observation: Digest,
  receipt: Digest,
  order: Counter.positive(),
});

const Evidence = Terminal.extend({ repeat: RepeatSource.optional(), edit: Edit });

const Reading = z.object({
  requestId: Counter.positive(), text: Text, basis: Digest, sequence: Counter,
});
export const StructuralReading = Reading.readonly();
export type StructuralReading = z.infer<typeof StructuralReading>;

const PAIR = 2;
const IN_PROGRESS = 'in-progress';
const COMPLETE = 'complete';
const Transition = z.strictObject({
  entry: Counter.positive().max(PAIR), priorHead: Digest, head: Digest, attempt: Digest, receipt: Digest,
});
const Script = z.strictObject({
  register: z.literal('a1'), macroId: Digest, recorded: z.array(Digest).min(1).max(PAIR),
  applied: Counter.max(PAIR), transitions: z.array(Transition).max(PAIR),
  reading: Digest, obstructed: Transition.extend({ reason: z.enum(["not-ascii-letter", "no-ascii-byte"]) }).nullable(),
  posture: z.enum(["obstructed", "recording", "ready", COMPLETE, IN_PROGRESS]),
}).refine(report => {
  const { applied, transitions, reading, obstructed } = report;
  if (applied !== transitions.length || new Set(report.recorded).size !== report.recorded.length) return false;
  if (!applied && !obstructed) return true;
  return validPlayback(report.recorded, transitions, reading, obstructed);
}).refine(report => {
  if (report.obstructed) return report.posture === OBSTRUCTED;
  if (report.applied === PAIR) return report.posture === COMPLETE;
  if (report.applied) return report.posture === IN_PROGRESS;
  return report.posture === (report.recorded.length === PAIR ? "ready" : "recording");
});

function validPlayback(recorded: string[], transitions: z.infer<typeof Transition>[], reading: string, obstructed: z.infer<typeof Transition> | null): boolean {
  const applied = transitions.length;
  if (recorded.length !== PAIR || !validChain(transitions)) return false;
  if (applied && transitions.at(-1)?.head !== reading) return false;
  return !obstructed || validStop(obstructed, reading, transitions);
}

function validStop(obstructed: z.infer<typeof Transition>, reading: string, transitions: z.infer<typeof Transition>[]): boolean {
  const applied = transitions.length;
  return (obstructed.entry === applied + 1 && obstructed.priorHead === reading &&
    obstructed.head === reading && transitions.every(step =>
      step.receipt !== obstructed.receipt && step.attempt !== obstructed.attempt));
}

function validChain(steps: z.infer<typeof Transition>[]): boolean {
  return steps.every((step, i) => {
    if (step.entry !== i + 1 || step.priorHead === step.head) return false;
    const prior = steps[i - 1];
    return !prior || (prior.head === step.priorHead && prior.receipt !== step.receipt && prior.attempt !== step.attempt);
  });
}

const Projection = z.strictObject({
  ...Reading.shape,
  kind: z.literal(PROJECTION),
  cursor: Counter,
  mode: z.literal('normal'),
  register: Text,
  pending: Text,
  evidence: Evidence.nullable(),
  motion: Terminal.optional(),
  script: Script.optional(),
});

const Obstruction = z.strictObject({
  requestId: Counter.positive(),
  kind: z.literal(OBSTRUCTED),
  code: z.string().regex(/^[a-z-]+$/u),
  message: Text,
});
const Reply = z.discriminatedUnion('kind', [Projection, Obstruction]);

export type JimReply = z.infer<typeof Reply>;
export type JimProjection = z.infer<typeof Projection>;
export type PhysicalKey = { readonly key: string; readonly modifiers: number; readonly composing: boolean };

export function openRequest(initialText: string) {
  return { requestId: FIRST_REQUEST, kind: OPEN, initialText };
}

export function keyRequest(previous: JimProjection, event: PhysicalKey) {
  return {
    requestId: previous.requestId + 1, kind: KEY,
    sequence: previous.sequence + 1, basis: previous.basis,
    key: event.key, modifiers: event.modifiers, composing: event.composing,
  };
}

export function decodeReply(line: string, previous?: JimProjection, expected = previous == null ? FIRST_REQUEST : previous.requestId + 1): JimReply {
  const reply = Reply.safeParse(JSON.parse(line));
  if (!reply.success) throw new TypeError('Invalid Jim reply');
  return validateReply(reply.data, previous, expected);
}

function validateReply(value: JimReply, previous: JimProjection | undefined, expected: number): JimReply {
  if (value.requestId !== expected) throw new TypeError('Invalid Jim reply');
  if (value.kind === PROJECTION && !isSuccessor(value, previous)) throw new TypeError('Stale Jim reply');
  return value;
}

function isSuccessor(value: JimProjection, previous?: JimProjection): boolean {
  if (value.cursor > Buffer.byteLength(value.text)) return false;
  if (value.motion) return validMotion(value, previous);
  if (value.sequence === 0) return previous == null && value.evidence == null && !value.script;
  return validChange(value, previous);
}

function validMotion(value: JimProjection, previous?: JimProjection): boolean {
  if (value.sequence !== 1 || value.cursor !== 1 || value.evidence || value.script) return false;
  if (value.register || value.pending || !/^[\x00-\x7f]{2}/u.test(value.text)) return false;
  return followsGenesis(previous, value);
}

function followsGenesis(previous: JimProjection | undefined, value: JimProjection): boolean {
  if (!previous) return true;
  return previous.sequence === 0 && previous.cursor === 0 &&
    previous.text === value.text && previous.basis !== value.basis;
}

function validChange(value: JimProjection, previous?: JimProjection): boolean {
  if (value.evidence == null || value.evidence.order < value.sequence) return false;
  if (value.script && !validScript(value.script, value.evidence)) return false;
  if (previous && value.script?.obstructed) return followsStop(previous, value);
  return preservesReplay(previous?.script, value.script) && validEvidence(value, previous);
}

function preservesReplay(prior: JimProjection['script'], next: JimProjection['script']): boolean {
  if (prior?.posture !== IN_PROGRESS || next?.posture !== COMPLETE) return true;
  return sameScript(prior, next) && isDeepStrictEqual(prior.transitions[0], next.transitions[0]);
}

function validEvidence(value: JimProjection, previous?: JimProjection): boolean {
  if (!value.evidence) return false;
  if (!validPair(value, previous, value.evidence)) return false;
  if (!validRepeat(value.evidence, value.sequence, previous)) return false;
  if (previous == null) return true;
  return follows(previous, value, value.evidence);
}

type Proof = z.infer<typeof Evidence>;

function validPair(value: JimProjection, previous: JimProjection | undefined, proof: Proof): boolean {
  const { second } = proof.edit;
  if (!second) return true;
  if (value.script || proof.repeat || value.register.length > 0) return false;
  return validPairText(value.text, previous, proof.edit);
}

function validPairText(text: string, previous: JimProjection | undefined, edit: Proof['edit']): boolean {
  const { start, resultEnd, second } = edit;
  if (!second) return false;
  const bytes = Buffer.from(text);
  if (second.end > bytes.length || !isUtf8(bytes.subarray(start, resultEnd)) ||
      !isUtf8(bytes.subarray(second.start, second.end))) return false;
  if (!previous) return true;
  return matchesPair(Buffer.from(previous.text), bytes, edit);
}

function matchesPair(before: Buffer, after: Buffer, edit: Proof['edit']): boolean {
  const { start, resultEnd, second } = edit;
  if (!second || before.length !== after.length) return false;
  const same = (from: number, to: number) => before.subarray(from, to).equals(after.subarray(from, to));
  return same(0, start) && same(resultEnd, second.start) && same(second.end, before.length) &&
    !same(start, resultEnd) && !same(second.start, second.end);
}

function validRepeat(current: Proof, sequence: number, previous?: JimProjection): boolean {
  const source = current.repeat;
  const prior = previous?.evidence;
  if (source == null) return true;
  if (prior?.edit.second) return false;
  if (sequence < MIN_REPEAT_SEQUENCE || source.attempt === current.attempt || source.receipt === current.receipt) return false;
  if (prior == null) return true;
  return matchesSource(source, prior);
}

function matchesSource(source: z.infer<typeof RepeatSource>, prior: Proof): boolean {
  if (prior.repeat != null) return isDeepStrictEqual(source, prior.repeat);
  return source.attempt === prior.attempt && source.receipt === prior.receipt && source.head === prior.edit.priorHead;
}

function validScript(report: z.infer<typeof Script>, proof: Proof): boolean {
  const last = report.transitions.at(-1);
  return report.reading === proof.edit.head && (!last || (last.receipt === proof.receipt &&
    last.attempt === proof.attempt && last.priorHead === proof.edit.priorHead));
}

function followsStop(previous: JimProjection, next: JimProjection): boolean {
  const prior = previous.script;
  const script = next.script;
  if (!prior || !script || !sameScript(prior, script)) return false;
  if (previous.basis !== next.basis) {
    return startsPlayback(prior, script) && validEvidence(next, previous);
  }
  if (!retainedPrefix(prior, script)) return false;
  return isDeepStrictEqual(next, { ...previous, requestId: next.requestId, script });
}

function startsPlayback(prior: z.infer<typeof Script>, script: z.infer<typeof Script>): boolean {
  return !prior.obstructed && prior.applied !== 1 && script.obstructed?.entry === PAIR;
}

function retainedPrefix(prior: z.infer<typeof Script>, script: z.infer<typeof Script>): boolean {
  // A completed run can start over and stop before its first write.
  if (prior.applied === PAIR && script.applied === 0) return true;
  return isDeepStrictEqual(prior.transitions, script.transitions) &&
    (!prior.obstructed || isDeepStrictEqual(prior.obstructed, script.obstructed));
}

function follows(previous: JimProjection, next: JimProjection, proof: z.infer<typeof Evidence>): boolean {
  if (previous.basis === next.basis) return false;
  if (next.sequence === previous.sequence + PAIR) return followsPair(previous, next, proof);
  if (previous.sequence + 1 !== next.sequence) return false;
  const prior = previous.evidence;
  return prior == null || (proof.order > prior.order && proof.release === prior.release &&
    proof.edit.priorHead === prior.edit.head);
}

function sameScript(left: z.infer<typeof Script>, right: z.infer<typeof Script>): boolean {
  return left.macroId === right.macroId && isDeepStrictEqual(left.recorded, right.recorded);
}

function followsPair(previous: JimProjection, next: JimProjection, proof: Proof): boolean {
  const prior = previous.evidence;
  const script = next.script;
  if (!prior || !script || !previous.script || !sameScript(script, previous.script)) return false;
  return script.applied === PAIR && script.transitions[0]?.priorHead === prior.edit.head &&
    proof.order >= prior.order + PAIR && proof.release === prior.release;
}

const EXPLAIN_RANGE = 'explainRange';
export const RANGE = 'range';
const IMPORT = 'import';
const EDIT = 'edit';
const UNAVAILABLE = 'unavailable';
const PARTIAL = 'partial';
const Fragment = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal(IMPORT), ...Interval, sourceHead: Digest, sourceStart: Offset, sourceEnd: Offset }),
  z.strictObject({ kind: z.literal(EDIT), ...Interval, evidence: Evidence }),
  z.strictObject({ kind: z.literal(UNAVAILABLE), ...Interval, reason: z.literal('history-unavailable') }),
]);
const ProofSystem = z.enum(['Verkle/IPA', 'ZK', 'DID', 'UCAN']);
const Proof = z.discriminatedUnion('posture', [
  z.strictObject({ posture: z.literal('none') }),
  z.strictObject({ posture: z.enum(['descriptor-only', 'verified', 'unverified']), system: ProofSystem }),
]);
const Range = z.strictObject({
  proof: Proof,
  requestId: Counter.positive(), kind: z.literal(RANGE), bufferId: Digest, basis: Digest, head: Digest,
  ...Interval, coverage: z.enum([COMPLETE, PARTIAL, UNAVAILABLE]), fragments: z.array(Fragment).min(1).max(LEAF_BYTES),
});
const RangeReply = z.discriminatedUnion('kind', [Range, Obstruction]);
type Fragment = z.infer<typeof Fragment>;
type Range = z.infer<typeof Range>;
type RangeRequest = ReturnType<typeof rangeRequest>;
export type JimRangeReply = z.infer<typeof RangeReply>;

export function rangeRequest(view: JimProjection, start: number, end: number, requestId: number) {
  return { requestId, kind: EXPLAIN_RANGE, basis: view.basis, start: Counter.parse(start), end: Counter.parse(end) };
}

export function decodeRangeReply(line: string, request: RangeRequest, view: JimProjection): JimRangeReply {
  const reply = RangeReply.safeParse(JSON.parse(line));
  if (!reply.success || reply.data.requestId !== request.requestId) throw new TypeError('Invalid Jim range reply');
  const value = reply.data;
  if (value.kind === OBSTRUCTED) return value;
  if (!matchesRange(value, request, view) || !coversRange(value, view)) throw new TypeError('Inconsistent Jim range reply');
  return value;
}

function matchesRange(value: Range, request: RangeRequest, view: JimProjection): boolean {
  return value.basis === view.basis && value.basis === request.basis &&
    value.start === request.start && value.end === request.end &&
    (view.evidence == null || view.evidence.edit.head === value.head);
}

function coversRange(value: Range, view: JimProjection): boolean {
  const bytes = Buffer.from(view.text);
  let offset = value.start;
  let missing = 0;
  for (const part of value.fragments) {
    if (part.start !== offset || !validSpan(part, bytes) || !validOrigin(part, view, value.head)) return false;
    if (part.kind === UNAVAILABLE) missing += part.end - part.start;
    offset = part.end;
  }
  return offset === value.end && coverage(missing, offset - value.start) === value.coverage;
}

function coverage(missing: number, length: number) {
  return missing === 0 ? COMPLETE : missing === length ? UNAVAILABLE : PARTIAL;
}

function validSpan(part: Fragment, bytes: Buffer): boolean {
  return part.start < part.end && part.end <= bytes.length && isUtf8(bytes.subarray(part.start, part.end));
}

function validOrigin(part: Fragment, view: JimProjection, head: string): boolean {
  if (part.kind === UNAVAILABLE) return true;
  const prior = view.evidence;
  if (part.kind === EDIT) {
    if (!prior || !isDeepStrictEqual(part.evidence, prior)) return false;
    return containsFragment(prior.edit, part);
  }
  return validImport(part, view, head);
}

function containsFragment(edit: Proof['edit'], part: Fragment): boolean {
  const { start, resultEnd, second } = edit;
  if (part.start >= start && part.end <= resultEnd) return true;
  return second != null && part.start >= second.start && part.end <= second.end;
}

// The current provider retains one transition. Its prior head can
// identify the import only on the first edit.
function validImport(part: Extract<Fragment, { kind: typeof IMPORT }>, view: JimProjection, head: string): boolean {
  const prior = view.evidence;
  if (part.sourceEnd - part.sourceStart !== part.end - part.start) return false;
  if (prior == null) return part.sourceHead === head && part.sourceStart === part.start;
  if (intersectsEdit(part, prior.edit)) return false;
  return view.sequence === 1 && part.sourceHead === prior.edit.priorHead &&
    part.sourceStart === part.start + prior.edit.priorEnd - prior.edit.resultEnd;
}

function intersectsEdit(part: Fragment, edit: Proof['edit']): boolean {
  const { start, resultEnd, second } = edit;
  if (part.start < resultEnd && part.end > start) return true;
  return second != null && part.start < second.end && part.end > second.start;
}

const KEY_REFUSAL = 'key-obstructed';
const RESOLVED = 'resolved';
const BLOCKED = 'blocked';
const ERASE = 'erase';
const TOGGLE = 'toggle-case';
const MISSING_SOURCE = 'missing-source';
const EMPTY_BUFFER = 'empty-buffer';
const UNRESOLVED = 'target-unresolved';

function refusal(view: JimProjection, code: string): string {
  if (code !== KEY_REFUSAL) return code;
  if (!view.evidence) return MISSING_SOURCE;
  return view.text.length === 0 ? EMPTY_BUFFER : UNRESOLVED;
}

function describeSource(view: JimProjection) {
  const prior = view.evidence;
  if (prior?.edit.second) return { basis: view.basis, sourceReceipt: null, intent: null };
  const sourceReceipt = prior?.repeat?.receipt ?? prior?.receipt ?? null;
  const intent = prior && (prior.edit.resultEnd === prior.edit.start ? ERASE : TOGGLE);
  return { basis: view.basis, sourceReceipt, intent };
}

// Describe the two span shapes admitted by this release after settlement.
// A refusal has no new receipt and cannot disclose a private Edict check.
export function explainDot(view: JimProjection, result: JimReply) {
  const prior = view.evidence;
  const source = describeSource(view);
  if (result.kind === OBSTRUCTED) {
    return { ...source, outcome: BLOCKED, target: null, reason: refusal(view, result.code) };
  }
  const proof = result.evidence;
  if (!prior || !proof?.repeat || proof.repeat.receipt !== source.sourceReceipt ||
      proof.edit.resultEnd !== prior.edit.resultEnd) throw new TypeError('Inconsistent repeat evidence');
  const target = { start: proof.edit.start, end: proof.edit.priorEnd };
  return { ...source, outcome: RESOLVED, target };
}

// Only terminal recordings carry display metadata. Native frames always use the strict Reply above.
const DisplayFields = { why: z.json().optional() };
const RecordedReply = z.discriminatedUnion('kind', [
  Projection.extend(DisplayFields), Obstruction.extend(DisplayFields),
]);

export function decodeRecordedReply(line: string, previous: JimProjection | undefined, expected: number): JimReply {
  const { why, ...frame } = RecordedReply.parse(JSON.parse(line));
  const reply = validateReply(frame, previous, expected);
  if (why !== undefined && (!previous || !isDeepStrictEqual(why, explainDot(previous, reply)))) {
    throw new TypeError('Invalid recorded repeat explanation');
  }
  return reply;
}
