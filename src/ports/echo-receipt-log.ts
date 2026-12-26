/**
 * The receipts a host's Echo authority has produced in this session: each
 * outcome that carries a receipt and an admitted tick (an edit, a checkpoint,
 * or an open), and each refusal's code, whichever call was refused. Every
 * value is copied from the host's own outcome; nothing is derived or invented.
 */
export const EchoReceiptLogEntryKinds = Object.freeze({
  Applied: 'applied',
  Refused: 'refused',
} as const);

/** Who issued a refusal: Echo itself, or the host adapter's own check. */
export const EchoRefusalIssuers = Object.freeze({
  Echo: 'echo',
  Host: 'host',
} as const);

export type EchoRefusalIssuer = typeof EchoRefusalIssuers[keyof typeof EchoRefusalIssuers];

export interface EchoReceiptLogApplied {
  readonly kind: typeof EchoReceiptLogEntryKinds.Applied;
  readonly receiptId: string;
  readonly admittedTickId: string;
}

export interface EchoReceiptLogRefused {
  readonly kind: typeof EchoReceiptLogEntryKinds.Refused;
  readonly code: string;
  readonly issuer: EchoRefusalIssuer;
}

export type EchoReceiptLogEntry = EchoReceiptLogApplied | EchoReceiptLogRefused;

export interface EchoReceiptLogPort {
  /** Oldest first. A copy: the caller cannot change the log. */
  entries(): readonly EchoReceiptLogEntry[];
}
