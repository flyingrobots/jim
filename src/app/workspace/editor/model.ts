import type { EditorMode, PendingNormal } from './mode.js';

export const RegisterKinds = Object.freeze({
  Char: 'char',
  Line: 'line',
} as const);

export type RegisterKind = typeof RegisterKinds[keyof typeof RegisterKinds];

export interface RegisterState {
  readonly kind: RegisterKind;
  readonly text: string;
  readonly lineSeparator?: '\n' | '\r\n';
  readonly source?: RegisterSourceState;
}
export interface RegisterSourceState {
  readonly basisDigest: string;
  readonly operation: string;
  readonly rangeEnd: number;
  readonly rangeStart: number;
}
export type VimRepeatTargetShape = 'charwise' | 'linewise';
export interface VimRepeatTargetState {
  readonly basisDigest: string;
  readonly rangeEnd: number;
  readonly rangeStart: number;
  readonly shape: VimRepeatTargetShape;
}
export interface VimRepeatState {
  readonly change?: {
    readonly start: number;
    readonly lines: readonly string[];
    readonly onEmpty?: { readonly previous?: VimRepeatState };
  } | { readonly replacement: string };
  readonly description: string;
  readonly keys: readonly string[];
  readonly replayPolicy?: 'resolve-current-basis';
  readonly sourceBasisDigest?: string;
  readonly target?: VimRepeatTargetState;
}
export interface VimMarkState {
  readonly basisDigest: string;
  readonly column: number;
  readonly row: number;
}
export const VimSearchDirections = Object.freeze({
  Backward: 'backward',
  Forward: 'forward',
} as const);
export type VimSearchDirection = typeof VimSearchDirections[keyof typeof VimSearchDirections];
export interface VimSearchState {
  readonly direction: VimSearchDirection;
  readonly pattern: string;
  readonly searchId?: string;
}
/** UTF-16 text indexes, in the pre-edit text, of a Vim edit. A put inserts at an empty range. */
export interface OperatorTextRange {
  readonly startIndex: number;
  readonly endIndex: number;
}

export interface EditorState {
  readonly path: string;
  readonly lines: readonly string[];
  readonly cursorRow: number;
  readonly cursorCol: number;
  readonly scrollRow: number;
  readonly scrollCol: number;
  readonly dirty: boolean;
  readonly readOnly: boolean;
  readonly mode: EditorMode;
  readonly pendingNormal?: PendingNormal;
  readonly pendingVimKeys?: readonly string[];
  readonly register?: RegisterState;
  readonly registers?: Readonly<Record<string, RegisterState>>;
  readonly lastVimEdit?: VimRepeatState;
  readonly lastOperatorRange?: OperatorTextRange;
  readonly marks?: Readonly<Record<string, VimMarkState>>;
  readonly lastSearch?: VimSearchState;
}
