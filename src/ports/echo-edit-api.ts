/**
 * The JavaScript surface of Echo's trusted-host edit demo (`warp-wasm` built
 * with `trusted-edit-host`, echo#1690). The page holds no text authority: it
 * proposes edits and Echo commits them. Offsets are UTF-8 byte offsets.
 */

export interface EchoEditBasis {
  /** Hex digest of the observed text. */
  readonly digest: string;
  /** Worldline tick of the commit that produced it; 0 for the opening text. */
  readonly worldlineTick: number;
}

export interface EchoEditReceipt {
  readonly posture: string;
  readonly commitId: string;
  readonly stateRootBefore: string;
  readonly stateRootAfter: string;
  readonly worldlineTickAfter: number;
}

export interface EchoEditCommitted {
  readonly receipt: EchoEditReceipt;
  readonly basisBefore: EchoEditBasis;
  readonly basisAfter: EchoEditBasis;
  readonly start: number;
  readonly end: number;
  readonly inserted: number;
}

export interface EchoEditView {
  readonly basis: EchoEditBasis;
  readonly text: string;
  readonly offset: number;
  readonly truncated: boolean;
  readonly totalLen: number;
}

export const EchoEditRefusalKinds = Object.freeze({
  StaleBasis: 'stale_basis',
  UnknownBasis: 'unknown_basis',
  BadRange: 'bad_range',
  TooLarge: 'too_large',
  Echo: 'echo',
} as const);

export type EchoEditRefusalKind = (typeof EchoEditRefusalKinds)[keyof typeof EchoEditRefusalKinds];

export interface EchoEditRefusal {
  readonly kind: EchoEditRefusalKind;
  readonly message: string;
}

export type EchoEditReadResult =
  | { readonly ok: true; readonly view: EchoEditView }
  | { readonly ok: false; readonly refusal: EchoEditRefusal };

export type EchoEditProposeResult =
  | { readonly ok: true; readonly committed: EchoEditCommitted }
  | { readonly ok: false; readonly refusal: EchoEditRefusal };

export interface EchoEditApi {
  edit_open(text: string): number;
  edit_close(handle: number): void;
  edit_read(handle: number, offset: number, limit: number): EchoEditReadResult;
  edit_propose(handle: number, basis: EchoEditBasis, start: number, end: number, replacement: string): EchoEditProposeResult;
  edit_history(handle: number): readonly EchoEditCommitted[];
}
