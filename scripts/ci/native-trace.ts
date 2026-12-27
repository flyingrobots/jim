import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

// Release is the Echo policy identity seen on a settled key. The SHA-256
// separately covers all six compiler fixtures, including the resolver.
export const RELEASE = '16766a3c983ff997268dd3d98c4ae606f3587ade35e4dca83c363163a8c5c46b';
const PACKAGES = 'f2266304372aff2146a9c85566a6256d2b8283d9dac081a87aba8fa67f079f74';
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
export function workspacePackageSha256() {
  const lock = readFileSync('edict/replace-range/rope/edict.build-lock.json', 'utf8');
  return z.object({ packageSha256: DIGEST }).parse(JSON.parse(lock)).packageSha256;
}

const Workspace = z.strictObject({
  bufferId: DIGEST, initialHeadId: DIGEST, headId: DIGEST, receiptId: DIGEST,
  commitId: DIGEST, readingId: DIGEST, packageSha256: DIGEST, isolated: z.literal(true),
}).refine(row => row.headId !== row.initialHeadId && row.packageSha256 === workspacePackageSha256());

const Pins = z.strictObject({
  corridor: z.literal(WITNESS), packagesSha256: z.literal(PACKAGES), workspace: Workspace,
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
    corridor: report.corridor, packagesSha256: report.packagesSha256, workspace: report.workspace,
    initialBasis: report.initial.basis, legacy: report.legacy.code, patch: report.patch.code,
    committed: { basis: report.committed.basis, ...report.committed.evidence },
    recovered: { basis: report.recovered.basis, ...report.recovered.evidence },
  });
}
