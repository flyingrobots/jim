import { z } from 'zod';
import { DIGEST, replacePackageSha256 } from './authority-observation.ts';

const MARKER = 'GATE_E ';
const Graph = { before: DIGEST, after: DIGEST };
const Native = z.strictObject({
  coordinate: z.literal('jedit.text.replace_range@2.replaceRange'),
  packageSha256: DIGEST, packageAdmission: DIGEST,
  invocationAdmission: DIGEST, invocation: DIGEST,
  receipt: DIGEST, commit: DIGEST, tip: DIGEST,
  ...Graph, text: z.literal('abc!'),
  legacy: z.strictObject({ ...Graph, code: z.literal('generated-operation-unavailable') }),
  missingPackage: z.strictObject({
    ...Graph, code: z.literal('echo-obstructed'), reason: z.literal('OperationUnavailable'),
  }),
});

export function traceFromCargo(output: string) {
  const records = output.split('\n').filter(line => line.startsWith(MARKER));
  const [record] = records;
  if (!record || records.length !== 1) throw Error('expected exactly one native trace');
  const result = Native.parse(JSON.parse(record.slice(MARKER.length)));
  if (result.packageSha256 !== replacePackageSha256() || result.commit !== result.tip ||
      result.before === result.after) throw Error('edit disagrees with package, tip or graph');
  for (const refusal of [result.legacy, result.missingPackage]) {
    if (refusal.before !== result.before || refusal.before !== refusal.after) {
      throw Error('refusal changed the graph or used a different basis');
    }
  }
  return result;
}
