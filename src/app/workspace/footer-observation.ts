/** Layout-independent facts observed by the workspace application. */
export interface FooterSurfaceFacts {
  readonly label: string;
  readonly emphasis?: string;
  readonly detailEmphasized?: boolean;
  readonly identity: string;
  readonly identityIsPath?: boolean;
  readonly detail: string;
  /**
   * Set while the user cannot go on without reading the detail. The detail then takes the room it needs
   * from the identity, and this shorter wording replaces it where it does not fit beside the label.
   */
  readonly detailShort?: string;
  readonly active: boolean;
}

/** A stretch of a text, as string offsets with `end` exclusive. */
export interface FooterTextSpan {
  readonly start: number;
  readonly end: number;
}
