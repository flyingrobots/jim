import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

// Release is the Echo policy identity seen on a settled key. The SHA-256
// separately covers all six compiler fixtures, including the resolver.
export const RELEASE = 'abd8baa7371c2f81fe706eef6328b067a3a6e31acf6b4a534de6d62acf635278';
const PACKAGES = '99a5cb8c5ebd520fecf9397fc9aa892f65e1c9d783d93e17ceeed23433563b28';
const STAGES = ['request', 'observe', 'decide', 'apply', 'settle', 'resolve'];
export const WITNESS = 'jim-observer-replay';
export const DIGEST = z.string().regex(/^[0-9a-f]{64}$/);

export const SOURCE = 'edict/jim/src/Jim.edict';

export function sourceSha256() {
  return createHash('sha256').update(readFileSync(SOURCE)).digest('hex');
}

export function packagesSha256() {
  const hash = createHash('sha256');
  for (const stage of STAGES) {
    const bytes = readFileSync('edict/jim/packages/' + stage + '.cbor');
    hash.update(createHash('sha256').update(bytes).digest());
  }
  return z.literal(PACKAGES).parse(hash.digest('hex'));
}

const Edit = z.strictObject({
  priorHead: DIGEST, head: DIGEST, start: z.literal(0), priorEnd: z.literal(1), resultEnd: z.literal(0),
}).refine(edit => edit.head !== edit.priorHead);
const Evidence = z.strictObject({
  edit: Edit,
  attempt: DIGEST, release: z.literal(RELEASE), receipt: DIGEST,
  order: z.literal(1), reading: DIGEST, observation: DIGEST,
});
const View = z.strictObject({
  kind: z.literal('projection'), mode: z.literal('normal'), pending: z.literal(''),
  cursor: z.literal(0), basis: DIGEST, requestId: z.literal(1),
});
const Initial = View.extend({
  text: z.literal('abc'), register: z.literal(''), sequence: z.literal(0), evidence: z.null(),
});
const Recovered = View.extend({
  text: z.literal('bc'), register: z.literal('a'), sequence: z.literal(1), evidence: Evidence,
});
const Refusal = z.strictObject({
  kind: z.literal('obstructed'), requestId: z.literal(2),
  code: z.literal('invalid-protocol-request'), message: z.literal('Jim refused the request'),
});
const Pins = z.strictObject({
  corridor: z.literal(WITNESS), packagesSha256: z.literal(PACKAGES), noDispatcher: z.literal(true),
});

export const ObserverReport = Pins.extend({
  ok: z.literal(true), initial: Initial, legacy: Refusal,
  patch: Refusal.extend({ requestId: z.literal(3) }),
  committed: Recovered.extend({ requestId: z.literal(4) }), recovered: Recovered,
}).refine(report => report.initial.basis !== report.committed.basis &&
  isDeepStrictEqual(report.recovered, { ...report.committed, requestId: 1 }), 'Jim replay differs');

const Proof = Evidence.extend({ basis: DIGEST });
export const Native = Pins.extend({
  initialBasis: DIGEST, committed: Proof, recovered: Proof,
  legacy: Refusal.shape.code, patch: Refusal.shape.code,
}).refine(trace => trace.initialBasis !== trace.committed.basis &&
  isDeepStrictEqual(trace.committed, trace.recovered), 'Jim evidence differs');

export function opaqueTrace(report: z.infer<typeof ObserverReport>) {
  return Native.parse({
    corridor: report.corridor, packagesSha256: report.packagesSha256, noDispatcher: report.noDispatcher,
    initialBasis: report.initial.basis, legacy: report.legacy.code, patch: report.patch.code,
    committed: { basis: report.committed.basis, ...report.committed.evidence },
    recovered: { basis: report.recovered.basis, ...report.recovered.evidence },
  });
}
