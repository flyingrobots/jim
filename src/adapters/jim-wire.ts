import { z } from 'zod';

export const LEAF_BYTES = 4096;
export const OBSTRUCTED = 'obstructed';
const OPEN = 'open';
const KEY = 'key';
const PROJECTION = 'projection';
const FIRST_REQUEST = 1;
const Counter = z.int().nonnegative();
const Digest = z.string().regex(/^[0-9a-f]{64}$/u);
const Text = z.string().refine(value => value.isWellFormed() && Buffer.byteLength(value) <= LEAF_BYTES);
const Edit = z.strictObject({
  priorHead: Digest, head: Digest, start: z.literal(0), priorEnd: z.literal(1), resultEnd: z.literal([0, 1]),
}).refine(span => span.priorHead !== span.head);
const Evidence = z.strictObject({
  edit: Edit,
  attempt: Digest,
  release: Digest,
  reading: Digest,
  observation: Digest,
  receipt: Digest,
  order: Counter.positive(),
});

const Projection = z.strictObject({
  requestId: Counter.positive(),
  kind: z.literal(PROJECTION),
  text: Text,
  cursor: Counter,
  mode: z.literal('normal'),
  register: Text,
  pending: Text,
  basis: Digest,
  sequence: Counter,
  evidence: Evidence.nullable(),
});

const Reply = z.discriminatedUnion('kind', [
  Projection,
  z.strictObject({
    requestId: Counter.positive(),
    kind: z.literal(OBSTRUCTED),
    code: z.string().regex(/^[a-z-]+$/u),
    message: Text,
  }),
]);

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

export function decodeReply(line: string, previous?: JimProjection): JimReply {
  const reply = Reply.safeParse(JSON.parse(line));
  const expected = previous == null ? FIRST_REQUEST : previous.requestId + 1;
  if (!reply.success || reply.data.requestId !== expected) throw new TypeError('Invalid Jim reply');
  const value = reply.data;
  if (value.kind === PROJECTION && !isSuccessor(value, previous)) throw new TypeError('Stale Jim reply');
  return value;
}

function isSuccessor(value: JimProjection, previous?: JimProjection): boolean {
  if (value.cursor > Buffer.byteLength(value.text)) return false;
  if (value.sequence === 0) return previous == null && value.evidence == null;
  if (value.evidence == null || value.evidence.order < value.sequence) return false;
  if (previous == null) return true;
  return follows(previous, value, value.evidence);
}

function follows(previous: JimProjection, next: JimProjection, proof: z.infer<typeof Evidence>): boolean {
  if (previous.sequence + 1 !== next.sequence || previous.basis === next.basis) return false;
  const prior = previous.evidence;
  return prior == null || (proof.order > prior.order && proof.release === prior.release &&
    proof.edit.priorHead === prior.edit.head);
}
