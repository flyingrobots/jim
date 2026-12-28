import { EchoTextHostAdapterObstructionCodes, EchoTextHostReopenObstructionCodes } from '../ports/echo-text-contract-host.js';
import { EchoRefusalIssuers, type EchoRefusalIssuer } from '../ports/echo-receipt-log.js';

/**
 * Codes Jim's own native host process returns for its checks on a request, on
 * its protocol or on a reopened import anchor. The process also relays what
 * Echo judged (`echo-obstructed`, `intent-not-applied`, `observation-obstructed`),
 * so any other code is Echo's.
 */
const NATIVE_HOST_CODES: ReadonlySet<string> = new Set([
  'invalid-request',
  'stale-basis',
  'missing-fact',
  'malformed-fact',
  'generated-operation-unavailable',
  'protocol-obstructed',
  'frame-too-large',
  'invalid-protocol-request',
  ...Object.values(EchoTextHostReopenObstructionCodes),
  ...Object.values(EchoTextHostAdapterObstructionCodes),
]);

export function nativeRefusalIssuer(code: string): EchoRefusalIssuer {
  return NATIVE_HOST_CODES.has(code) ? EchoRefusalIssuers.Host : EchoRefusalIssuers.Echo;
}
