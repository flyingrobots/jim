/** Layout-independent facts observed by the workspace application. */
export interface FooterSurfaceFacts {
  readonly label: string;
  readonly emphasis?: string;
  readonly detailEmphasized?: boolean;
  readonly identity: string;
  readonly identityIsPath?: boolean;
  readonly detail: string;
  readonly active: boolean;
}

/** A stretch of a text, as string offsets with `end` exclusive. */
export interface FooterTextSpan {
  readonly start: number;
  readonly end: number;
}
